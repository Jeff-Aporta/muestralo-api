/**
 * Envío a la Graph API (`POST /{phone_number_id}/messages`) con reintentos y backoff exponencial con azar.
 * Clasificación de errores (tomada de @kapso/whatsapp-cloud-api-js y de los códigos de Meta):
 * - reintentar: 5xx, red caída, throttling (`4`, `80007`, `130429`, `131048`, `131056`; respeta `Retry-After`) y
 *   errores transitorios del servidor (`1`, `2`, `131000`, `131016`, `133004`, `133005`);
 * - NO reintentar: fuera de la ventana de 24 h (`131047`), destinatario no permitido en número de prueba (`131030`),
 *   cuenta sin método de pago (`131042`), integridad (`368`), token (`190`), parámetros (`100`, `131008`, `131009`,
 *   `131026`…) y PLANTILLAS que no valen (`132000`, `132001`, `132005`, `132007`): se guarda como `fallido` y el
 *   proceso sigue.
 * Además, un intervalo mínimo entre envíos por número (`WA_MS_ENTRE_ENVIOS`) para no pegarle al límite de Meta.
 *
 * LA ESPERA LA PONE EL MÓDULO COMPARTIDO (`reintentar()` de `deno-utils/reintentos`, consumido por CDN con su pin
 * en el alias `@jeff-aporta/deno-utils/` del `deno.json` de este bot): espera creciente con azar y `Retry-After`
 * respetado. AQUÍ queda la REGLA DEL
 * BOT: qué errores se reintentan y qué espera mínima se le pide a Meta (el throttling `131056`).
 */
import { reintentar } from "@jeff-aporta/deno-utils/reintentos/reintentar.mjs";
import { esBsuid } from "./bsuid.ts";
import type { Decision } from "../core/schemas.ts";
import type { Dispatch } from "../core/schemas.ts";
import type { Enviador } from "../core/schemas.ts";

const THROTTLING = new Set([4, 80007, 130429, 131048, 131056]);
const TRANSITORIOS = new Set([1, 2, 131000, 131016, 133004, 133005]);

/**
 * LOS ERRORES DE PLANTILLA de Meta (no se reintentan NUNCA):
 *   132000 la plantilla no existe (el nombre no es el aprobado) · 132001 el idioma no vale ·
 *   132005 el número de parámetros no es el de la plantilla · 132007 el idioma de la plantilla no
 *   coincide con el pedido.
 *
 * POR QUÉ: son de CONFIGURACIÓN (el `app.yml` del bot o el panel de plantillas de Meta), no de red:
 * reintentar no los arregla y cada intento gasta cuota de la plantilla.
 */
export const ERRORS_TEMPLATE = new Set([132000, 132001, 132005, 132007]);

/** ¿El error de Meta es de plantilla (nombre, idioma o parámetros que no valen)? */
export function isFailureFromTemplate(code: number | null): boolean {
  return code !== null && ERRORS_TEMPLATE.has(code);
}

/**
 * Qué hacer con un error de Meta (código + HTTP): la REGLA DEL BOT (qué se reintenta).
 *
 * `esperaMs` es la espera que se LE PIDE a Meta: su `Retry-After` si lo manda, o el mínimo del throttling
 * `131056` (que Meta no avisa con `Retry-After`). Si es 0, la espera la pone el módulo compartido (creciente
 * con azar). `_n` es el número de intento (desde 1): ya no decide la espera (la deja el módulo compartido), pero
 * el parámetro se queda para no cambiar el contrato de la función.
 */
export function decide(code: number | null, http: number, _n: number, retryAfterS: number | null = null): Decision {
  if (retryAfterS !== null && retryAfterS >= 0) return { reintentar: true, esperaMs: retryAfterS * 1000 };
  // Una plantilla que no vale no se reintenta (es configuración, no red).
  if (isFailureFromTemplate(code)) return { reintentar: false, esperaMs: 0 };
  if (code !== null && THROTTLING.has(code)) return { reintentar: true, esperaMs: code === 131056 ? 6000 : 0 };
  if (code !== null && TRANSITORIOS.has(code)) return { reintentar: true, esperaMs: 0 };
  if (http === 0 || http >= 500) return { reintentar: true, esperaMs: 0 };
  return { reintentar: false, esperaMs: 0 };
}

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Un error que SÍ se reintenta: lleva la espera que la regla del bot pide (como `Retry-After`), para que la
 * espere el módulo compartido (que es quien espera).
 */
class RetryableFailure extends Error {
  readonly respuesta: { headers: Headers };
  constructor(message: string, esperaMs: number) {
    super(message);
    this.respuesta = { headers: new Headers(esperaMs > 0 ? { "retry-after": String(esperaMs / 1000) } : {}) };
  }
}

/**
 * Crea el enviador real: token por número, reintentos (máx. `intentos`) y espaciado por número.
 *
 * `opciones.espera` es la espera del MÓDULO COMPARTIDO (la de entre intentos): se pasa solo para las pruebas
 * (así no hay que esperar de verdad); el producto usa la espera del módulo.
 */
export function createEnviador(
  version: string,
  tokenFor: (iphone: string) => string,
  options: { intentos?: number; msEntreEnvios?: number; fetch?: typeof fetch; espera?: (ms: number) => Promise<void> } = {},
): Enviador {
  const attempts = options.intentos ?? 4;
  const separation = options.msEntreEnvios ?? Number(Deno.env.get("WA_MS_ENTRE_ENVIOS") ?? 100);
  const pedir = options.fetch ?? fetch;
  const last = new Map<string, number>();
  return async (iphone, body) => {
    let failure = "sin intentos";
    let code: number | null = null;
    let reintentable = false;
    const bodies = variantes(body);
    try {
      // El módulo compartido es quien espera (creciente, con azar y respetando el `Retry-After`).
      return await reintentar(
        async (i: number): Promise<Dispatch> => {
          const n = i + 1;
          const falta = (last.get(iphone) ?? 0) + separation - Date.now();
          if (falta > 0) await espera(falta);
          last.set(iphone, Date.now());
          let http = 0;
          let retryAfter: number | null = null;
          for (const c of bodies) {
            http = 0;
            retryAfter = null;
            try {
              const res = await pedir(`https://graph.facebook.com/${version}/${iphone}/messages`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tokenFor(iphone)}` }, body: JSON.stringify(c), signal: AbortSignal.timeout(20_000) });
              http = res.status;
              retryAfter = res.headers.get("retry-after") ? Number(res.headers.get("retry-after")) : null;
              const json = await res.json().catch(() => ({})) as Record<string, any>;
              if (res.ok) return { ok: true, wamid: json?.messages?.[0]?.id ?? null, error: null, codigo: null, intentos: n, reintentable: false };
              code = typeof json?.error?.code === "number" ? json.error.code : null;
              failure = `${code ?? http} ${json?.error?.message ?? res.statusText}`.trim().slice(0, 500);
            } catch (e) {
              failure = `red: ${e instanceof Error ? e.message : String(e)}`.slice(0, 500);
            }
            // Error de parámetro del destinatario: prueba la otra variante (`recipient` <-> `to`) sin gastar el intento.
            if (code === 100 || code === 131008 || code === 131026) continue;
            break;
          }
          const d = decide(code, http, n, retryAfter);
          reintentable = d.reintentar;
          // No se reintenta: se devuelve el fallo tal cual (el proceso sigue, el bot nunca se calla).
          if (!d.reintentar) return { ok: false, wamid: null, error: failure, codigo: code, intentos: n, reintentable: false };
          // Se reintenta: el módulo compartido espera y vuelve a intentarlo.
          throw new RetryableFailure(failure, d.esperaMs);
        },
        {
          intentos: attempts,
          esperaInicial: 500,
          factor: 2,
          // El tope del módulo NO recorta el `Retry-After` de Meta (el bot lo respetaba entero): 5 min de tope
          // y la espera creciente nunca llega (con 4 intentos son 2 s como mucho).
          esperaMaxima: 300_000,
          azar: 0.2,
          espera: options.espera,
        },
      );
    } catch {
      // Se agotaron los intentos: se devuelve el último error (nunca se lanza al llamador).
      return { ok: false, wamid: null, error: failure, codigo: code, intentos: attempts, reintentable };
    }
  };
}

/**
 * El destinatario viaja en `to` (un teléfono) o en `recipient` (un BSUID): Meta pide el BSUID en `recipient`.
 * Un teléfono nunca lleva punto, así que no hay ambigüedad.
 */
export function withRecipient(body: Record<string, unknown>, target: string): Record<string, unknown> {
  const c = { ...body };
  if (esBsuid(target)) c["recipient"] = target;
  else c["to"] = target;
  return c;
}

/**
 * LOS DATOS DE UN NÚMERO EN META (el nombre verificado y el teléfono visible).
 *
 * Es lo que llena el estado de los números (para saber de dónde sale cada uno). Si Meta no contesta, se devuelve
 * `null` y el número se queda con lo que ya se sabía: el bot nunca se calla por esto.
 */
export async function lookupNumberMeta(
  version: string,
  tokenFor: (iphone: string) => string,
  iphone: string,
  options?: { fetch?: typeof fetch },
): Promise<{ display: string | null; nombre: string | null } | null> {
  const pedir = options?.fetch ?? fetch;
  try {
    const res = await pedir(
      `https://graph.facebook.com/${version}/${iphone}?fields=verified_name,display_phone_number`,
      { headers: { authorization: `Bearer ${tokenFor(iphone)}` }, signal: AbortSignal.timeout(10_000) },
    );
    if (!res.ok) return null;
    const json = await res.json().catch(() => ({})) as Record<string, any>;
    const name = json?.["verified_name"] ? String(json["verified_name"]).slice(0, 120) : null;
    const display = json?.["display_phone_number"] ? String(json["display_phone_number"]).slice(0, 40) : null;
    if (!name && !display) return null;
    return { display, nombre: name };
  } catch {
    return null;
  }
}

/** Cuerpo de un texto libre (solo dentro de la ventana de 24 h). */
export function bodyText(target: string, text: string, answerA?: string | null): Record<string, unknown> {
  const c: Record<string, unknown> = { messaging_product: "whatsapp", recipient_type: "individual", type: "text", text: { preview_url: false, body: text } };
  if (answerA) c["context"] = { message_id: answerA };
  return withRecipient(c, target);
}

/**
 * EL MEDIO YA SUBIDO A META: una imagen, un audio, un video, un sticker o un documento.
 *
 * POR QUÉ: WhatsApp NO acepta el archivo en el mensaje. Los bytes se suben antes a Meta
 * (POST /{phone_number_id}/media, ver `crearSubidorMedio`) y el mensaje lleva el `media_id`.
 * Si se mandara la URL del API, Meta la descarga con SUS servidores (que no alcanzan 127.0.0.1) y
 * el mensaje queda con «Media upload error»: el wamid sale pero el cliente nunca lo ve.
 */
export function bodyMedio(
  target: string,
  tipo: "image" | "audio" | "video" | "sticker" | "document",
  mediaId: string,
  pie?: string | null,
  name?: string | null,
): Record<string, unknown> {
  const medio: Record<string, unknown> = { id: mediaId };
  // El sticker no admite pie (Meta lo rechaza) y el documento necesita el nombre del archivo.
  if (pie && tipo !== "sticker") medio["caption"] = pie;
  if (tipo === "document" && name) medio["filename"] = name;
  return withRecipient({ messaging_product: "whatsapp", recipient_type: "individual", type: tipo, [tipo]: medio }, target);
}

/** Cuerpo de una imagen (el QR del pago). */
export function bodyImage(target: string, mediaId: string, pie?: string | null): Record<string, unknown> {
  return bodyMedio(target, "image", mediaId, pie);
}

/** Cuerpo de un enlace con botones (el que acompaña al link de pago). */
export function bodyLink(target: string, url: string, text?: string | null): Record<string, unknown> {
  const body: Record<string, unknown> = { messaging_product: "whatsapp", recipient_type: "individual", type: "interactive", interactive: { type: "cta_url", body: { text: text ?? url }, action: { name: "cta_url", parameters: { display_text: "Abrir el link de pago", url } } } };
  return withRecipient(body, target);
}

/** Cuerpo de unos botones de respuesta. */
export function bodyButtons(target: string, text: string, buttons: { id?: string; titulo: string }[]): Record<string, unknown> {
  const body: Record<string, unknown> = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: text },
      action: { buttons: buttons.slice(0, 3).map((b, i) => ({ type: "reply", reply: { id: b.id ?? String(i + 1), title: b.titulo.slice(0, 20) } })) },
    },
  };
  return withRecipient(body, target);
}

/** Cuerpo de una lista de opciones. `button` es el texto que la abre: sin él, Meta la rechaza (131009). */
export function bodyList(target: string, text: string, secciones: { titulo?: string; filas: { id?: string; titulo: string; descripcion?: string }[] }[], button = "Ver opciones"): Record<string, unknown> {
  const body: Record<string, unknown> = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: text },
      action: { button: (button.trim() || "Ver opciones").slice(0, 20), sections: secciones.map((s) => ({ title: (s.titulo ?? "Opciones").slice(0, 24), rows: s.filas.slice(0, 10).map((f, i) => ({ id: f.id ?? String(i + 1), title: f.titulo.slice(0, 24), ...(f.descripcion ? { description: f.descripcion.slice(0, 72) } : {}) })) })) },
    },
  };
  return withRecipient(body, target);
}

/** Cuerpo de una ubicación. */
export function bodyUbicacion(target: string, latitud: number, longitud: number, name: string, address?: string | null): Record<string, unknown> {
  const body: Record<string, unknown> = { messaging_product: "whatsapp", recipient_type: "individual", type: "location", location: { latitude: latitud, longitude: longitud, name: name, ...(address ? { address: address } : {}) } };
  return withRecipient(body, target);
}

/**
 * Cuerpo de una tarjeta de contacto. Meta exige, ademas del nombre completo, al menos una de sus partes (131009 si falta).
 * `wa_id` es lo que pinta el boton de escribirle: solo va con el numero completo (con indicativo).
 */
export function bodyContact(target: string, name: string, phones: string[]): Record<string, unknown> {
  const tarjeta = {
    name: { formatted_name: name, first_name: name },
    phones: phones.map((t) => {
      const waId = t.replace(/\D/g, "");
      return waId.length > 10 ? { phone: `+${waId}`, type: "CELL", wa_id: waId } : { phone: t, type: "CELL" };
    }),
  };
  const body: Record<string, unknown> = { messaging_product: "whatsapp", recipient_type: "individual", type: "contacts", contacts: [tarjeta] };
  return withRecipient(body, target);
}

/** Cuerpo de una reacción a un mensaje. */
export function bodyReaccion(target: string, idMessage: string, emoji: string): Record<string, unknown> {
  return withRecipient({ messaging_product: "whatsapp", recipient_type: "individual", type: "reaction", reaction: { message_id: idMessage, emoji } }, target);
}

/** Los bytes de un contenido multimedia: acepta el data URL (`data:image/png;base64,...`) o base64 pelado. */
export function bytesOfContent(content: string): Uint8Array<ArrayBuffer> | null {
  const bruto = String(content ?? "").trim();
  if (!bruto) return null;
  const base64 = bruto.startsWith("data:") ? bruto.slice(bruto.indexOf(",") + 1) : bruto;
  try {
    const binario = atob(base64);
    const bytes = new Uint8Array(binario.length);
    for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/** Un nombre de archivo con la extension del mime (Meta lo pide en el multipart). */
function nameOfFile(mime: string): string {
  const ext = mime.split("/")[1]?.split(";")[0]?.trim() || "bin";
  return "archivo." + (ext === "jpeg" ? "jpg" : ext);
}

/** El mime de un contenido multimedia (del data URL o del que le digan). */
export function mimeOfContent(content: string, porDefecto = "application/octet-stream"): string {
  const m = /^data:([^;,]+)/i.exec(String(content ?? "").trim());
  return m?.[1]?.trim() || porDefecto;
}

/**
 * SUBE LOS BYTES A META y devuelve el `media_id` con el que se manda el mensaje.
 *
 * POR QUÉ: Meta no acepta el archivo dentro del mensaje (solo el `media_id`). La subida es la
 * «Resumable Upload API»: POST /{phone_number_id}/media con los bytes en el cuerpo y los datos del
 * archivo en las cabeceras (`file_offset`, `file_size`, `type`).
 */
export type SubidorMedio = (iphone: string, bytes: Uint8Array<ArrayBuffer>, mime: string) => Promise<{ ok: boolean; id: string | null; error: string | null }>;

/** Crea el subidor de medios (el que llama a la Graph API). */
export function createSubidorMedio(version: string, tokenFor: (iphone: string) => string, options: { fetch?: typeof fetch } = {}): SubidorMedio {
  const pedir = options.fetch ?? fetch;
  return async (iphone, bytes, mime) => {
    const token = tokenFor(iphone);
    let res: Response;
    try {
      // Meta pide MULTIPART con `messaging_product`, `type` y `file` (no cabeceras: con cabeceras
      // responde «(#100) The parameter messaging_product is required»).
      const formulario = new FormData();
      formulario.append("messaging_product", "whatsapp");
      formulario.append("type", mime);
      formulario.append("file", new Blob([bytes as unknown as BlobPart], { type: mime }), nameOfFile(mime));
      res = await pedir(`https://graph.facebook.com/${version}/${iphone}/media`, {
        method: "POST",
        headers: { "authorization": `Bearer ${token}` },
        body: formulario,
        signal: AbortSignal.timeout(60_000),
      });
    } catch (e) {
      return { ok: false, id: null, error: `red: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300) };
    }
    const text = await res.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text.slice(0, 200) };
    }
    if (!res.ok) {
      const reason = data?.error?.message ?? data?.error ?? `Meta respondió ${res.status}`;
      return { ok: false, id: null, error: String(reason).slice(0, 300) };
    }
    const id = String(data?.id ?? "");
    if (!id) return { ok: false, id: null, error: "Meta no devolvió el media_id" };
    // Subida por partes: si Meta dice que le falta el final, se cierra con el último POST.
    const received = Number(data?.file_offset ?? bytes.length);
    if (data?.file_offset !== undefined && received < bytes.length) {
      try {
        const end = await pedir(`https://graph.facebook.com/${version}/${id}`, {
          method: "POST",
          headers: { "authorization": `Bearer ${token}`, "file_offset": String(bytes.length), "type": mime },
          body: new Uint8Array(0),
          signal: AbortSignal.timeout(30_000),
        });
        if (!end.ok) return { ok: false, id: null, error: `Meta no cerró la subida: ${end.status}` };
      } catch {
        // El media_id ya sirve: se sigue con el envío.
      }
    }
    return { ok: true, id, error: null };
  };
}

/**
 * DESCARGA UN MEDIO DE META (la nota de voz que manda el cliente).
 *
 * POR QUÉ DOS PASOS: en el webhook, Meta no manda los bytes: manda un `media_id`. Con ese id se pide la URL
 * del archivo (`GET /{media_id}`) y esa URL se descarga CON el token (es temporal y va con la cabecera de
 * autorización: sin ella, Meta contesta 401).
 */
export type DescargadorMedio = (
  iphone: string,
  mediaId: string,
) => Promise<{ ok: boolean; bytes: Uint8Array; mime: string | null; error: string | null }>;

/** Crea el descargador de medios (el que llama a la Graph API). */
export function createDescargadorMedio(version: string, tokenFor: (iphone: string) => string, options: { fetch?: typeof fetch } = {}): DescargadorMedio {
  const pedir = options.fetch ?? fetch;
  return async (iphone, mediaId) => {
    const token = tokenFor(iphone);
    try {
      const res = await pedir(`https://graph.facebook.com/${version}/${mediaId}`, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        return { ok: false, bytes: new Uint8Array(0), mime: null, error: `meta ${res.status}: ${body.slice(0, 200)}`.trim() };
      }
      const data = (await res.json().catch(() => ({}))) as { url?: string; mime_type?: string };
      if (!data.url) return { ok: false, bytes: new Uint8Array(0), mime: data.mime_type ?? null, error: "meta no dio la url del medio" };
      const bin = await pedir(data.url, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(60_000),
      });
      if (!bin.ok) return { ok: false, bytes: new Uint8Array(0), mime: data.mime_type ?? null, error: `descarga ${bin.status}` };
      const bytes = new Uint8Array(await bin.arrayBuffer());
      if (!bytes.length) return { ok: false, bytes, mime: data.mime_type ?? null, error: "el medio vino vacío" };
      return { ok: true, bytes, mime: data.mime_type ?? null, error: null };
    } catch (e) {
      return { ok: false, bytes: new Uint8Array(0), mime: null, error: `red: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300) };
    }
  };
}

/** Cuerpo de una plantilla aprobada (sirve fuera de la ventana). */
export function bodyTemplate(target: string, name: string, language: string, parameters: string[] = []): Record<string, unknown> {
  const components = parameters.length ? [{ type: "body", parameters: parameters.map((t) => ({ type: "text", text: t })) }] : [];
  return withRecipient({ messaging_product: "whatsapp", type: "template", template: { name: name, language: { code: language }, components } }, target);
}

/**
 * Si el envío va con `recipient` (BSUID) y Meta lo rechaza por parámetro, se prueba con `to` (que también acepta
 * BSUIDs). Solo para los envíos con `recipient`: los de teléfono no se duplican.
 */
export function variantes(body: Record<string, unknown>): Record<string, unknown>[] {
  const dest = body["recipient"];
  if (typeof dest !== "string" || !dest || body["to"]) return [body];
  const { recipient, ...resto } = body;
  return [body, { ...resto, to: recipient }];
}

/** Cuerpo de «leído + escribiendo…» de un entrante (cortesía: si falla, no pasa nada). */
export function bodyRead(wamid: string): Record<string, unknown> {
  return { messaging_product: "whatsapp", status: "read", message_id: wamid, typing_indicator: { type: "text" } };
}

/** Parte un texto largo en trozos de hasta `max` (Meta acepta 4096 caracteres por mensaje), por párrafos. */
export function split(text: string, max = 4000): string[] {
  const chunks: string[] = [];
  let resto = text.trim();
  while (resto.length > max) {
    const corte = Math.max(resto.lastIndexOf("\n\n", max), resto.lastIndexOf("\n", max), resto.lastIndexOf(" ", max));
    const i = corte > max / 2 ? corte : max;
    chunks.push(resto.slice(0, i).trim());
    resto = resto.slice(i).trim();
  }
  if (resto) chunks.push(resto);
  return chunks;
}
