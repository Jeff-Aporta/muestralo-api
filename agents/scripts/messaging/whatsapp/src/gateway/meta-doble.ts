/**
 * EL DOBLE DE LA GRAPH API DE META (la Cloud API de WhatsApp).
 *
 * QUÉ ES: un simulador de `POST /{phone_number_id}/messages`. Recibe el CUERPO que se iba a mandar (o la petición
 * neutra, y arma él el cuerpo) y contesta lo que contestaría Meta: el `wamid` del mensaje, o el ERROR REAL de Meta
 * (131009, 131047, 131026, 131053, 132000…) con su código, su mensaje, su tipo y su traza. El doble NO llama a Meta:
 * sirve para probar el bot y el CRM sin gastar cuota y sin necesitar una cuenta de verdad.
 *
 * POR QUÉ ES UN MÓDULO QUE NO IMPORTA NADA: el CRM lo consume por CDN (jsDelivr, con el SHA pineado en su
 * `deno.json`). Si este fichero arrastrara el alias desnudo de DER o de `deno-utils`, el CRM mezclaría dos versiones
 * de un repo en el mismo import map: la trampa de los pines (`agents/herramientas/check-pines.mjs`). Los tipos están
 * en `./schemas.ts` (que tampoco importa nada) y el BSUID se lee con `./bsuid.ts` (que tampoco importa nada).
 *
 * LOS LÍMITES SON LOS DE META (no los del bot): el texto de un mensaje suelto admite 4096 caracteres; el de un
 * mensaje de botones o de un enlace, 1024; el de una lista, 4096; un botón de respuesta, 3 y con el título de 20
 * caracteres; una lista, 10 secciones y 10 filas EN TOTAL (no por sección), con el título de la fila de 24, su
 * descripción de 72 y su identificador de 200; el texto del botón que abre la lista, 20; el `display_text` del
 * enlace, 20; el pie de un medio, 1024. La tabla con las fuentes está en `agents/specs/meta-doble.md`.
 *
 * EL CÓDIGO DE UN ERROR DIFIERE DEL DE OTRO:
 *   - 131008: falta un parámetro obligatorio (`to`, `type`, `text.body`, `action.button`…).
 *   - 131009: el parámetro está, pero su valor no vale (demasiado largo, demasiados botones, un tipo que no existe).
 *   - 131051: el tipo de mensaje no lo admite la Cloud API.
 * Los tres son DEFINITIVOS: no se reintentan (los reintenta solo quien clasifica, `decide()` de `graph.ts`).
 */
import { esBsuid } from "./bsuid.ts";
import type { MetaContext, MetaError, MetaOption, MetaProblem, MetaRequest, MetaResponse, MetaValidation } from "./schemas.ts";

/**
 * LOS LÍMITES QUE META PUBLICA (los que el doble hace cumplir). Van aquí y no en `schemas.ts` porque son DATOS, no
 * tipos: los tipos viven en `schemas.ts`.
 */
export const META_LIMITS = {
  /** El texto de un mensaje suelto (y el de una lista). */
  text: 4096,
  /** El texto de un mensaje de botones o de un enlace. */
  interactiveText: 1024,
  /** El pie de un medio (el `caption`). */
  caption: 1024,
  /** El texto del botón que abre la lista. */
  listButton: 20,
  /** Cuántos botones de respuesta caben. */
  buttons: 3,
  /** El título de un botón de respuesta. */
  buttonTitle: 20,
  /** El identificador de un botón de respuesta. */
  buttonId: 256,
  /** Cuántas secciones caben en una lista. */
  sections: 10,
  /** Cuántas filas caben en una lista (EN TOTAL, no por sección). */
  rows: 10,
  /** El título de una fila de lista. */
  rowTitle: 24,
  /** La descripción de una fila de lista. */
  rowDescription: 72,
  /** El identificador de una fila de lista. */
  rowId: 200,
  /** El título de una sección de lista. */
  sectionTitle: 24,
  /** El texto del botón de un enlace (`display_text`). */
  displayText: 20,
  /** El cuerpo de una plantilla. */
  templateBody: 1024,
  /** El nombre de una plantilla. */
  templateName: 512,
} as const;

/** Lo que Meta admite de cada medio: el tipo de archivo y el peso máximo. */
export const MEDIA_LIMITS: Record<string, { mimes: string[]; maxBytes: number }> = {
  imagen: { mimes: ["image/jpeg", "image/jpg", "image/png", "image/webp"], maxBytes: 5 * 1024 * 1024 },
  audio: {
    mimes: ["audio/aac", "audio/amr", "audio/mpeg", "audio/mp3", "audio/mp4", "audio/m4a", "audio/ogg", "audio/opus"],
    maxBytes: 16 * 1024 * 1024,
  },
  video: { mimes: ["video/mp4", "video/3gpp"], maxBytes: 16 * 1024 * 1024 },
  sticker: { mimes: ["image/webp"], maxBytes: 512 * 1024 },
  documento: {
    mimes: [
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-powerpoint",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "application/vnd.oasis.opendocument.text",
      "application/vnd.oasis.opendocument.spreadsheet",
      "text/plain",
      "text/csv",
    ],
    maxBytes: 100 * 1024 * 1024,
  },
};

/** EL MENSAJE DE META DE CADA CÓDIGO (tal como lo publica su tabla de errores). */
const MESSAGES: Record<number, string> = {
  100: "(#100) The parameter is required",
  130429: "(#130429) Rate limit hit",
  131008: "(#131008) The request is missing a required parameter",
  131009: "(#131009) Parameter value is not valid",
  131026: "(#131026) Unable to deliver message",
  131047: "(#131047) More than 24 hours have passed since the recipient last replied to the sender number",
  131051: "(#131051) Unsupported message type",
  131053: "(#131053) Unable to upload the media used in the message",
  132000: "(#132000) The number of variable parameter values does not match the template",
};

/** LA EXPLICACIÓN DE META DE CADA CÓDIGO (la segunda línea de su tabla de errores). */
const DESCRIPTIONS: Record<number, string> = {
  100: "The parameter is required.",
  130429: "Message failed to send because there were too many messages sent from this phone number in a short period of time.",
  131008: "The request is missing a required parameter. See the endpoint's reference to determine which parameters are required.",
  131009: "One or more parameter values are invalid. See the endpoint's reference to determine which values are supported for each parameter.",
  131026:
    "Unable to deliver message. This may be because the phone number is not registered on WhatsApp, the recipient has not accepted the WhatsApp Business Terms and Conditions, or the recipient's phone number is in a country or region where WhatsApp is not available.",
  131047: "More than 24 hours have passed since the recipient last replied to the sender number.",
  131051: "Unsupported message type.",
  131053:
    "Unable to upload the media used in the message. This may be because the media type is unsupported, the file size is too large, or the media could not be downloaded.",
  132000:
    "The number of variable parameter values included in the request did not match the number of variable parameters defined in the template.",
};

/** EL TEXTO DEL BOTÓN DEL ENLACE. Ojo con el tamaño: Meta admite 20 caracteres y este debe caber en ellos. */
const CTA_TEXT = "Abrir el link";

/** ¿Es un objeto? (la guarda para leer un cuerpo que no es de fiar). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** ¿Es un texto? */
function asText(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** ¿Es un número? */
function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** ¿Es una lista? */
function asList(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
}

/** Cuántos caracteres tiene un texto (por puntos de código: un emoji cuenta como uno). */
function lengthOf(value: string): number {
  return [...value].length;
}

/** Recorta un texto al límite de Meta (por puntos de código: no parte un emoji por la mitad). */
function trimTo(value: string, limit: number): string {
  return [...value].slice(0, limit).join("");
}

/** La traza del doble: es local y se ve que es del doble (nadie la confunde con una de Meta). */
function traceIdOf(body: unknown): string {
  const text = JSON.stringify(body) ?? "";
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `doble-${(hash >>> 0).toString(36)}`;
}

/** El error de Meta a partir del problema que encontró el doble. */
function faultOf(problem: MetaProblem, body: unknown): MetaError {
  const description = DESCRIPTIONS[problem.code] ?? "";
  return {
    code: problem.code,
    message: MESSAGES[problem.code] ?? `(#${problem.code}) Error`,
    type: "OAuthException",
    // La descripción de Meta y, detrás de una raya larga, la explicación EN PALABRAS (la que lee el asesor:
    // el CRM la separa con esa raya y se queda con ella).
    details: problem.detail ? `${description} — ${problem.detail}` : description,
    fbtrace_id: traceIdOf(body),
  };
}

/**
 * EL CUERPO DE META, con el destinatario: si el destinatario es un BSUID, va en `recipient`; si es un teléfono, en
 * `to` (Meta acepta los dos).
 */
export function withRecipient(body: Record<string, unknown>, target: string): Record<string, unknown> {
  const c = { ...body };
  if (esBsuid(target)) c["recipient"] = target;
  else c["to"] = target;
  return c;
}

/** El tipo de medio en el idioma de Meta (el del bot es en español). */
function mediaType(tipo: string): string {
  if (tipo === "documento") return "document";
  if (tipo === "imagen") return "image";
  return tipo;
}

/**
 * EL CUERPO DE META DE UNA PETICIÓN (sin el destinatario).
 *
 * `trimToLimits` recorta a los límites de Meta (lo que hace el bot: si un botón es más largo de 20 caracteres, se
 * acorta en vez de fallar). Sin él, el cuerpo sale tal cual: el doble lo juzga y dice lo que Meta diría.
 */
function rawBody(request: MetaRequest, trimToLimits: boolean): Record<string, unknown> {
  const base = { messaging_product: "whatsapp", recipient_type: "individual" };
  switch (request.tipo) {
    case "texto": {
      const body: Record<string, unknown> = { ...base, type: "text", text: { preview_url: false, body: request.texto } };
      if (request.citar) body["context"] = { message_id: request.citar };
      return body;
    }
    case "botones": {
      const buttons = trimToLimits ? request.botones.slice(0, META_LIMITS.buttons) : request.botones;
      return {
        ...base,
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: request.texto },
          action: {
            buttons: buttons.map((button: MetaOption, i: number) => ({
              type: "reply",
              reply: {
                id: button.id ?? String(i + 1),
                title: trimToLimits ? trimTo(button.titulo, META_LIMITS.buttonTitle) : button.titulo,
              },
            })),
          },
        },
      };
    }
    case "lista": {
      const button = request.boton?.trim() || "Ver opciones";
      const sections = request.secciones.map((section) => {
        const rows = trimToLimits ? section.filas.slice(0, META_LIMITS.rows) : section.filas;
        const title = section.titulo ?? "Opciones";
        return {
          title: trimToLimits ? trimTo(title, META_LIMITS.sectionTitle) : title,
          rows: rows.map((row: MetaOption, i: number) => ({
            id: row.id ?? String(i + 1),
            title: trimToLimits ? trimTo(row.titulo, META_LIMITS.rowTitle) : row.titulo,
            ...(row.descripcion
              ? { description: trimToLimits ? trimTo(row.descripcion, META_LIMITS.rowDescription) : row.descripcion }
              : {}),
          })),
        };
      });
      return {
        ...base,
        type: "interactive",
        interactive: {
          type: "list",
          body: { text: request.texto },
          action: { button: trimToLimits ? trimTo(button, META_LIMITS.listButton) : button, sections: sections },
        },
      };
    }
    case "enlace": {
      const url = request.botones[0]?.url ?? "";
      return {
        ...base,
        type: "interactive",
        interactive: {
          type: "cta_url",
          body: { text: request.texto || url },
          action: { name: "cta_url", parameters: { display_text: CTA_TEXT, url: url } },
        },
      };
    }
    case "imagen":
    case "audio":
    case "video":
    case "sticker":
    case "documento": {
      const type = mediaType(request.tipo);
      const medium: Record<string, unknown> = {};
      if (request.mediaId) medium["id"] = request.mediaId;
      else if (request.url) medium["link"] = request.url;
      if (request.pie && type !== "sticker") {
        medium["caption"] = trimToLimits ? trimTo(request.pie, META_LIMITS.caption) : request.pie;
      }
      if (type === "document" && request.nombre) medium["filename"] = request.nombre;
      const body: Record<string, unknown> = { ...base, type: type, [type]: medium };
      if (request.citar) body["context"] = { message_id: request.citar };
      return body;
    }
    case "ubicacion":
      return {
        ...base,
        type: "location",
        location: {
          latitude: request.latitud,
          longitude: request.longitud,
          name: request.nombre,
          ...(request.direccion ? { address: request.direccion } : {}),
        },
      };
    case "contacto": {
      const card = {
        name: { formatted_name: request.nombre, first_name: request.nombre },
        phones: request.telefonos.map((phone) => {
          const waId = phone.replace(/\D/g, "");
          return waId.length > 10 ? { phone: `+${waId}`, type: "CELL", wa_id: waId } : { phone: phone, type: "CELL" };
        }),
      };
      return { ...base, type: "contacts", contacts: [card] };
    }
    case "reaccion":
      return { ...base, type: "reaction", reaction: { message_id: request.idMensaje, emoji: request.emoji } };
    case "plantilla": {
      const parameters = request.parametros ?? [];
      const components = parameters.length
        ? [{ type: "body", parameters: parameters.map((text) => ({ type: "text", text: text })) }]
        : [];
      return {
        messaging_product: "whatsapp",
        type: "template",
        template: { name: request.nombre, language: { code: request.idioma }, components: components },
      };
    }
  }
}

/**
 * EL CUERPO DE META DE UNA PETICIÓN (con el destinatario).
 *
 * `trimToLimits` a false (el valor por defecto) deja el cuerpo tal cual lo pidió quien lo mandó: así el doble puede
 * decir lo que Meta diría (por ejemplo, que el mensaje lleva cuatro botones). El bot lo llama con `true`: recorta a
 * los límites de Meta y así el mensaje sale (con los botones de más, acortados).
 */
export function bodyOf(request: MetaRequest, target: string, options: { trimToLimits?: boolean } = {}): Record<string, unknown> {
  return withRecipient(rawBody(request, options.trimToLimits === true), target);
}

/** El problema del texto de un mensaje suelto. */
function problemOfText(body: Record<string, unknown>): MetaProblem | null {
  const text = isRecord(body["text"]) ? body["text"] : null;
  if (!text) return { code: 131008, field: "text", detail: "Falta el texto del mensaje (`text.body`)." };
  const content = asText(text["body"]);
  if (content === null) return { code: 131008, field: "text.body", detail: "Falta el texto del mensaje (`text.body`)." };
  if (lengthOf(content) > META_LIMITS.text) {
    return {
      code: 131009,
      field: "text.body",
      detail: `El texto tiene ${lengthOf(content)} caracteres y Meta admite ${META_LIMITS.text}.`,
    };
  }
  return null;
}

/** El problema de un medio (imagen, audio, video, sticker o documento). */
function problemOfMedia(body: Record<string, unknown>, type: string): MetaProblem | null {
  const medium = isRecord(body[type]) ? body[type] : null;
  if (!medium) return { code: 131008, field: type, detail: `Falta el medio del mensaje (\`${type}\`).` };
  const id = asText(medium["id"]);
  const link = asText(medium["link"]);
  if (!id?.trim() && !link?.trim()) {
    return {
      code: 131008,
      field: `${type}.id`,
      detail: "El medio necesita `id` (el `media_id` que devuelve Meta) o `link`.",
    };
  }
  const caption = asText(medium["caption"]);
  if (caption !== null && lengthOf(caption) > META_LIMITS.caption) {
    return {
      code: 131009,
      field: `${type}.caption`,
      detail: `El pie del medio tiene ${lengthOf(caption)} caracteres y Meta admite ${META_LIMITS.caption}.`,
    };
  }
  return null;
}

/** El problema de una ubicación. */
function problemOfLocation(body: Record<string, unknown>): MetaProblem | null {
  const location = isRecord(body["location"]) ? body["location"] : null;
  if (!location) return { code: 131008, field: "location", detail: "Falta la ubicación del mensaje (`location`)." };
  if (asNumber(location["latitude"]) === null) {
    return { code: 131008, field: "location.latitude", detail: "Falta la latitud de la ubicación." };
  }
  if (asNumber(location["longitude"]) === null) {
    return { code: 131008, field: "location.longitude", detail: "Falta la longitud de la ubicación." };
  }
  return null;
}

/** El problema de una tarjeta de contacto. */
function problemOfContacts(body: Record<string, unknown>): MetaProblem | null {
  const contacts = asList(body["contacts"]);
  if (!contacts?.length) {
    return { code: 131008, field: "contacts", detail: "La tarjeta de contacto necesita al menos un contacto." };
  }
  for (const [i, contact] of contacts.entries()) {
    const name = isRecord(contact) && isRecord(contact["name"]) ? asText(contact["name"]["formatted_name"]) : null;
    if (!name?.trim()) {
      return {
        code: 131008,
        field: `contacts[${i}].name.formatted_name`,
        detail: "Cada contacto necesita su nombre completo (`name.formatted_name`).",
      };
    }
  }
  return null;
}

/** El problema de una reacción. */
function problemOfReaction(body: Record<string, unknown>): MetaProblem | null {
  const reaction = isRecord(body["reaction"]) ? body["reaction"] : null;
  if (!reaction) return { code: 131008, field: "reaction", detail: "Falta la reacción del mensaje (`reaction`)." };
  if (!asText(reaction["message_id"])?.trim()) {
    return { code: 131008, field: "reaction.message_id", detail: "La reacción necesita el mensaje al que reacciona." };
  }
  // Un emoji vacío es válido: así se QUITA una reacción en Meta. Lo que no puede faltar es el campo.
  if (asText(reaction["emoji"]) === null) {
    return { code: 131008, field: "reaction.emoji", detail: "La reacción necesita el emoji." };
  }
  return null;
}

/** El problema de una plantilla. */
function problemOfTemplate(body: Record<string, unknown>): MetaProblem | null {
  const template = isRecord(body["template"]) ? body["template"] : null;
  if (!template) return { code: 131008, field: "template", detail: "Falta la plantilla del mensaje (`template`)." };
  if (!asText(template["name"])?.trim()) {
    return { code: 131008, field: "template.name", detail: "La plantilla necesita su nombre." };
  }
  const language = isRecord(template["language"]) ? template["language"] : null;
  if (!asText(language?.["code"])?.trim()) {
    return { code: 131008, field: "template.language.code", detail: "La plantilla necesita el código de su idioma." };
  }
  return null;
}

/** El problema de los botones de un mensaje interactivo. */
function problemOfButtons(action: Record<string, unknown>): MetaProblem | null {
  const buttons = asList(action["buttons"]);
  if (!buttons?.length) {
    return { code: 131008, field: "interactive.action.buttons", detail: "Un mensaje de botones necesita al menos un botón." };
  }
  if (buttons.length > META_LIMITS.buttons) {
    return {
      code: 131009,
      field: "interactive.action.buttons",
      detail: `El mensaje lleva ${buttons.length} botones y Meta admite ${META_LIMITS.buttons}.`,
    };
  }
  for (const [i, button] of buttons.entries()) {
    const reply = isRecord(button) && isRecord(button["reply"]) ? button["reply"] : null;
    if (!reply) {
      return {
        code: 131008,
        field: `interactive.action.buttons[${i}].reply`,
        detail: "Cada botón necesita su respuesta (`reply`, con `id` y `title`).",
      };
    }
    const title = asText(reply["title"]);
    if (title === null) {
      return {
        code: 131008,
        field: `interactive.action.buttons[${i}].reply.title`,
        detail: "Cada botón necesita su texto (`reply.title`).",
      };
    }
    if (lengthOf(title) > META_LIMITS.buttonTitle) {
      return {
        code: 131009,
        field: `interactive.action.buttons[${i}].reply.title`,
        detail: `El texto del botón tiene ${lengthOf(title)} caracteres y Meta admite ${META_LIMITS.buttonTitle}.`,
      };
    }
    const id = asText(reply["id"]);
    if (!id?.trim()) {
      return {
        code: 131008,
        field: `interactive.action.buttons[${i}].reply.id`,
        detail: "Cada botón necesita su identificador (`reply.id`).",
      };
    }
    if (lengthOf(id) > META_LIMITS.buttonId) {
      return {
        code: 131009,
        field: `interactive.action.buttons[${i}].reply.id`,
        detail: `El identificador del botón tiene ${lengthOf(id)} caracteres y Meta admite ${META_LIMITS.buttonId}.`,
      };
    }
  }
  return null;
}

/** El problema de una lista de opciones. */
function problemOfList(action: Record<string, unknown>): MetaProblem | null {
  const button = asText(action["button"]);
  if (!button?.trim()) {
    return {
      code: 131008,
      field: "interactive.action.button",
      detail: "La lista necesita el texto del botón que la abre (`action.button`).",
    };
  }
  if (lengthOf(button) > META_LIMITS.listButton) {
    return {
      code: 131009,
      field: "interactive.action.button",
      detail: `El botón que abre la lista tiene ${lengthOf(button)} caracteres y Meta admite ${META_LIMITS.listButton}.`,
    };
  }
  const sections = asList(action["sections"]);
  if (!sections?.length) {
    return { code: 131008, field: "interactive.action.sections", detail: "La lista necesita al menos una sección." };
  }
  if (sections.length > META_LIMITS.sections) {
    return {
      code: 131009,
      field: "interactive.action.sections",
      detail: `La lista lleva ${sections.length} secciones y Meta admite ${META_LIMITS.sections}.`,
    };
  }
  let rows = 0;
  for (const [s, section] of sections.entries()) {
    const sectionRows = isRecord(section) ? asList(section["rows"]) : null;
    if (!sectionRows?.length) {
      return {
        code: 131008,
        field: `interactive.action.sections[${s}].rows`,
        detail: "Cada sección de la lista necesita al menos una fila.",
      };
    }
    for (const [f, row] of sectionRows.entries()) {
      rows++;
      const id = isRecord(row) ? asText(row["id"]) : null;
      if (!id?.trim()) {
        return {
          code: 131008,
          field: `interactive.action.sections[${s}].rows[${f}].id`,
          detail: "Cada fila de la lista necesita su identificador (`id`).",
        };
      }
      if (lengthOf(id) > META_LIMITS.rowId) {
        return {
          code: 131009,
          field: `interactive.action.sections[${s}].rows[${f}].id`,
          detail: `El identificador de la fila tiene ${lengthOf(id)} caracteres y Meta admite ${META_LIMITS.rowId}.`,
        };
      }
      const title = isRecord(row) ? asText(row["title"]) : null;
      if (title === null) {
        return {
          code: 131008,
          field: `interactive.action.sections[${s}].rows[${f}].title`,
          detail: "Cada fila de la lista necesita su texto (`title`).",
        };
      }
      if (lengthOf(title) > META_LIMITS.rowTitle) {
        return {
          code: 131009,
          field: `interactive.action.sections[${s}].rows[${f}].title`,
          detail: `El texto de la fila tiene ${lengthOf(title)} caracteres y Meta admite ${META_LIMITS.rowTitle}.`,
        };
      }
      const description = isRecord(row) ? asText(row["description"]) : null;
      if (description !== null && lengthOf(description) > META_LIMITS.rowDescription) {
        return {
          code: 131009,
          field: `interactive.action.sections[${s}].rows[${f}].description`,
          detail: `La descripción de la fila tiene ${lengthOf(description)} caracteres y Meta admite ${META_LIMITS.rowDescription}.`,
        };
      }
    }
  }
  if (rows > META_LIMITS.rows) {
    return {
      code: 131009,
      field: "interactive.action.sections",
      detail: `La lista lleva ${rows} filas y Meta admite ${META_LIMITS.rows} en total (no por sección).`,
    };
  }
  return null;
}

/** El problema de un enlace (`cta_url`). */
function problemOfLink(action: Record<string, unknown>): MetaProblem | null {
  const parameters = isRecord(action["parameters"]) ? action["parameters"] : null;
  if (!parameters) {
    return { code: 131008, field: "interactive.action.parameters", detail: "El enlace necesita sus parámetros (`action.parameters`)." };
  }
  if (!asText(parameters["url"])?.trim()) {
    return { code: 131008, field: "interactive.action.parameters.url", detail: "El enlace necesita la dirección (`url`)." };
  }
  const display = asText(parameters["display_text"]);
  if (display !== null && lengthOf(display) > META_LIMITS.displayText) {
    return {
      code: 131009,
      field: "interactive.action.parameters.display_text",
      detail: `El texto del botón del enlace tiene ${lengthOf(display)} caracteres y Meta admite ${META_LIMITS.displayText}.`,
    };
  }
  return null;
}

/** El problema de un mensaje interactivo (botones, lista o enlace). */
function problemOfInteractive(body: Record<string, unknown>): MetaProblem | null {
  const interactive = isRecord(body["interactive"]) ? body["interactive"] : null;
  if (!interactive) {
    return { code: 131008, field: "interactive", detail: "Falta el mensaje interactivo (`interactive`)." };
  }
  const type = asText(interactive["type"]);
  if (type === null) {
    return { code: 131008, field: "interactive.type", detail: "Falta el tipo del mensaje interactivo (`interactive.type`)." };
  }
  const content = isRecord(interactive["body"]) ? asText(interactive["body"]["text"]) : null;
  if (content === null) {
    return {
      code: 131008,
      field: "interactive.body.text",
      detail: "Falta el texto del mensaje interactivo (`interactive.body.text`).",
    };
  }
  const action = isRecord(interactive["action"]) ? interactive["action"] : null;
  if (!action) {
    return { code: 131008, field: "interactive.action", detail: "Falta la acción del mensaje interactivo (`interactive.action`)." };
  }
  if (type === "button") {
    if (lengthOf(content) > META_LIMITS.interactiveText) {
      return {
        code: 131009,
        field: "interactive.body.text",
        detail: `El texto tiene ${lengthOf(content)} caracteres y Meta admite ${META_LIMITS.interactiveText}.`,
      };
    }
    return problemOfButtons(action);
  }
  if (type === "list") {
    if (lengthOf(content) > META_LIMITS.text) {
      return {
        code: 131009,
        field: "interactive.body.text",
        detail: `El texto tiene ${lengthOf(content)} caracteres y Meta admite ${META_LIMITS.text}.`,
      };
    }
    return problemOfList(action);
  }
  if (type === "cta_url") {
    if (lengthOf(content) > META_LIMITS.interactiveText) {
      return {
        code: 131009,
        field: "interactive.body.text",
        detail: `El texto tiene ${lengthOf(content)} caracteres y Meta admite ${META_LIMITS.interactiveText}.`,
      };
    }
    return problemOfLink(action);
  }
  return {
    code: 131051,
    field: "interactive.type",
    detail: `El mensaje interactivo «${type}» no lo admite la Cloud API (solo «button», «list» o «cta_url»).`,
  };
}

/** EL PROBLEMA DEL CUERPO (el primero que se encuentra; `null` si el cuerpo vale). */
function problemOf(body: unknown): MetaProblem | null {
  if (!isRecord(body)) {
    return { code: 131009, field: "body", detail: "El cuerpo del mensaje no es un objeto." };
  }
  // Un acuse de lectura (`status: "read"`) no es un mensaje: Meta lo acepta en el mismo endpoint y no se juzga.
  if (body["status"] === "read") return null;
  const product = asText(body["messaging_product"]);
  if (product === null) {
    return { code: 131008, field: "messaging_product", detail: "Falta `messaging_product` (tiene que ser «whatsapp»)." };
  }
  if (product !== "whatsapp") {
    return { code: 131009, field: "messaging_product", detail: "«messaging_product» tiene que ser «whatsapp»." };
  }
  const target = asText(body["to"]) ?? asText(body["recipient"]);
  if (!target?.trim()) {
    return { code: 131008, field: "to", detail: "Falta el destinatario (`to` o `recipient`)." };
  }
  const type = asText(body["type"]);
  if (type === null) {
    return { code: 131008, field: "type", detail: "Falta el tipo del mensaje (`type`)." };
  }
  if (type === "text") return problemOfText(body);
  if (type === "image" || type === "audio" || type === "video" || type === "sticker" || type === "document") {
    return problemOfMedia(body, type);
  }
  if (type === "location") return problemOfLocation(body);
  if (type === "contacts") return problemOfContacts(body);
  if (type === "reaction") return problemOfReaction(body);
  if (type === "template") return problemOfTemplate(body);
  if (type === "interactive") return problemOfInteractive(body);
  return { code: 131051, field: "type", detail: `El tipo de mensaje «${type}» no lo admite la Cloud API.` };
}

/**
 * VALIDA UN CUERPO COMO LO HARÍA META: los campos obligatorios, los tipos y los largos.
 *
 * `131008` es que falta un campo obligatorio; `131009` es que un valor no vale (demasiado largo, demasiados
 * botones…); `131051` es que el tipo de mensaje no existe. Los tres son definitivos: no se reintentan.
 */
export function validateBody(body: unknown): MetaValidation {
  const problem = problemOf(body);
  if (!problem) return { ok: true };
  return { ok: false, error: faultOf(problem, body) };
}

/**
 * VALIDA UN MEDIO COMO LO HARÍA META (la subida, no el mensaje): el tipo de archivo y el peso.
 * Si no vale, Meta responde `131053` («Unable to upload the media used in the message»).
 */
export function validateMedia(type: string, mime: string, bytes: number): MetaValidation {
  const rule = MEDIA_LIMITS[type];
  if (!rule) {
    return {
      ok: false,
      error: faultOf(
        { code: 131053, field: "media", detail: `El tipo de medio «${type}» no lo admite WhatsApp.` },
        null,
      ),
    };
  }
  // Los parámetros del tipo no cuentan: las notas de voz llegan como «audio/ogg; codecs=opus» y Meta las admite.
  const clean = (mime.split(";")[0] ?? "").trim().toLowerCase();
  if (!rule.mimes.includes(clean)) {
    return {
      ok: false,
      error: faultOf(
        { code: 131053, field: "media", detail: `El archivo es «${mime}» y WhatsApp no admite ese tipo de archivo.` },
        null,
      ),
    };
  }
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return {
      ok: false,
      error: faultOf({ code: 131053, field: "media", detail: "El archivo vino vacío." }, null),
    };
  }
  if (bytes > rule.maxBytes) {
    const size = (Math.ceil((bytes / 1024 / 1024) * 10) / 10).toString().replace(".", ",");
    const max = Math.round(rule.maxBytes / 1024 / 1024);
    return {
      ok: false,
      error: faultOf(
        { code: 131053, field: "media", detail: `El archivo pesa ${size} MB y WhatsApp admite hasta ${max} MB.` },
        null,
      ),
    };
  }
  return { ok: true };
}

/** ¿El cuerpo es el de una plantilla? */
function isTemplateBody(body: unknown): boolean {
  return isRecord(body) && body["type"] === "template";
}

/** Cuántos parámetros lleva la plantilla del cuerpo. */
function templateParameterCount(body: unknown): number {
  if (!isRecord(body)) return 0;
  const template = isRecord(body["template"]) ? body["template"] : null;
  if (!template) return 0;
  const components = asList(template["components"]);
  if (!components) return 0;
  let count = 0;
  for (const component of components) {
    if (!isRecord(component)) continue;
    const parameters = asList(component["parameters"]);
    if (parameters) count += parameters.length;
  }
  return count;
}

/**
 * LO QUE CONTESTARÍA META: el `wamid` del mensaje (si todo va bien) o el error real de Meta.
 *
 * El contexto es lo que el doble NO puede saber solo: si hay ventana de 24 h, si el destinatario es un número de
 * WhatsApp, si al número le queda cuota y cuántos parámetros espera la plantilla.
 */
export function respond(body: unknown, context: MetaContext = {}): MetaResponse {
  const validation = validateBody(body);
  if (!validation.ok) return { ok: false, http: 400, error: validation.error };
  if (context.quotaExhausted) {
    return {
      ok: false,
      http: 429,
      error: faultOf(
        { code: 130429, field: "rate_limit", detail: "El número ya mandó demasiados mensajes seguidos." },
        body,
      ),
    };
  }
  if (context.recipientIsWhatsapp === false) {
    return {
      ok: false,
      http: 400,
      error: faultOf(
        {
          code: 131026,
          field: "to",
          detail: "Ese destinatario no es un número de WhatsApp (o no ha aceptado los términos de WhatsApp Business).",
        },
        body,
      ),
    };
  }
  const template = isTemplateBody(body);
  if (context.windowOpen === false && !template) {
    return {
      ok: false,
      http: 400,
      error: faultOf(
        {
          code: 131047,
          field: "window",
          detail: "Han pasado más de 24 horas desde el último mensaje del cliente: solo vale una plantilla.",
        },
        body,
      ),
    };
  }
  if (template && context.templateParameters !== undefined && context.templateParameters !== templateParameterCount(body)) {
    return {
      ok: false,
      http: 400,
      error: faultOf(
        {
          code: 132000,
          field: "template.components",
          detail: `La plantilla espera ${context.templateParameters} parámetros y el mensaje lleva ${
            templateParameterCount(body)
          }.`,
        },
        body,
      ),
    };
  }
  return { ok: true, http: 200, wamid: `wamid.doble.${traceIdOf(body)}` };
}
