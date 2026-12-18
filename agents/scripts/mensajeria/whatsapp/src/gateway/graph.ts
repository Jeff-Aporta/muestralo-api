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
import type { Envio } from "../core/schemas.ts";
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
export const ERRORES_PLANTILLA = new Set([132000, 132001, 132005, 132007]);

/** ¿El error de Meta es de plantilla (nombre, idioma o parámetros que no valen)? */
export function esErrorDePlantilla(codigo: number | null): boolean {
  return codigo !== null && ERRORES_PLANTILLA.has(codigo);
}

/**
 * Qué hacer con un error de Meta (código + HTTP): la REGLA DEL BOT (qué se reintenta).
 *
 * `esperaMs` es la espera que se LE PIDE a Meta: su `Retry-After` si lo manda, o el mínimo del throttling
 * `131056` (que Meta no avisa con `Retry-After`). Si es 0, la espera la pone el módulo compartido (creciente
 * con azar). `_n` es el número de intento (desde 1): ya no decide la espera (la deja el módulo compartido), pero
 * el parámetro se queda para no cambiar el contrato de la función.
 */
export function decidir(codigo: number | null, http: number, _n: number, retryAfterS: number | null = null): Decision {
  if (retryAfterS !== null && retryAfterS >= 0) return { reintentar: true, esperaMs: retryAfterS * 1000 };
  // Una plantilla que no vale no se reintenta (es configuración, no red).
  if (esErrorDePlantilla(codigo)) return { reintentar: false, esperaMs: 0 };
  if (codigo !== null && THROTTLING.has(codigo)) return { reintentar: true, esperaMs: codigo === 131056 ? 6000 : 0 };
  if (codigo !== null && TRANSITORIOS.has(codigo)) return { reintentar: true, esperaMs: 0 };
  if (http === 0 || http >= 500) return { reintentar: true, esperaMs: 0 };
  return { reintentar: false, esperaMs: 0 };
}

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Un error que SÍ se reintenta: lleva la espera que la regla del bot pide (como `Retry-After`), para que la
 * espere el módulo compartido (que es quien espera).
 */
class ErrorReintentable extends Error {
  readonly respuesta: { headers: Headers };
  constructor(mensaje: string, esperaMs: number) {
    super(mensaje);
    this.respuesta = { headers: new Headers(esperaMs > 0 ? { "retry-after": String(esperaMs / 1000) } : {}) };
  }
}

/**
 * Crea el enviador real: token por número, reintentos (máx. `intentos`) y espaciado por número.
 *
 * `opciones.espera` es la espera del MÓDULO COMPARTIDO (la de entre intentos): se pasa solo para las pruebas
 * (así no hay que esperar de verdad); el producto usa la espera del módulo.
 */
export function crearEnviador(
  version: string,
  tokenPara: (iphone: string) => string,
  opciones: { intentos?: number; msEntreEnvios?: number; fetch?: typeof fetch; espera?: (ms: number) => Promise<void> } = {},
): Enviador {
  const intentos = opciones.intentos ?? 4;
  const separacion = opciones.msEntreEnvios ?? Number(Deno.env.get("WA_MS_ENTRE_ENVIOS") ?? 100);
  const pedir = opciones.fetch ?? fetch;
  const ultimo = new Map<string, number>();
  return async (iphone, cuerpo) => {
    let error = "sin intentos";
    let codigo: number | null = null;
    let reintentable = false;
    const cuerpos = variantes(cuerpo);
    try {
      // El módulo compartido es quien espera (creciente, con azar y respetando el `Retry-After`).
      return await reintentar(
        async (i: number): Promise<Envio> => {
          const n = i + 1;
          const falta = (ultimo.get(iphone) ?? 0) + separacion - Date.now();
          if (falta > 0) await espera(falta);
          ultimo.set(iphone, Date.now());
          let http = 0;
          let retryAfter: number | null = null;
          for (const c of cuerpos) {
            http = 0;
            retryAfter = null;
            try {
              const res = await pedir(`https://graph.facebook.com/${version}/${iphone}/messages`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tokenPara(iphone)}` }, body: JSON.stringify(c), signal: AbortSignal.timeout(20_000) });
              http = res.status;
              retryAfter = res.headers.get("retry-after") ? Number(res.headers.get("retry-after")) : null;
              const json = await res.json().catch(() => ({})) as Record<string, any>;
              if (res.ok) return { ok: true, wamid: json?.messages?.[0]?.id ?? null, error: null, codigo: null, intentos: n, reintentable: false };
              codigo = typeof json?.error?.code === "number" ? json.error.code : null;
              error = `${codigo ?? http} ${json?.error?.message ?? res.statusText}`.trim().slice(0, 500);
            } catch (e) {
              error = `red: ${e instanceof Error ? e.message : String(e)}`.slice(0, 500);
            }
            // Error de parámetro del destinatario: prueba la otra variante (`recipient` <-> `to`) sin gastar el intento.
            if (codigo === 100 || codigo === 131008 || codigo === 131026) continue;
            break;
          }
          const d = decidir(codigo, http, n, retryAfter);
          reintentable = d.reintentar;
          // No se reintenta: se devuelve el fallo tal cual (el proceso sigue, el bot nunca se calla).
          if (!d.reintentar) return { ok: false, wamid: null, error, codigo, intentos, reintentable: false };
          // Se reintenta: el módulo compartido espera y vuelve a intentarlo.
          throw new ErrorReintentable(error, d.esperaMs);
        },
        {
          intentos,
          esperaInicial: 500,
          factor: 2,
          // El tope del módulo NO recorta el `Retry-After` de Meta (el bot lo respetaba entero): 5 min de tope
          // y la espera creciente nunca llega (con 4 intentos son 2 s como mucho).
          esperaMaxima: 300_000,
          azar: 0.2,
          espera: opciones.espera,
        },
      );
    } catch {
      // Se agotaron los intentos: se devuelve el último error (nunca se lanza al llamador).
      return { ok: false, wamid: null, error, codigo, intentos, reintentable };
    }
  };
}

/**
 * El destinatario viaja en `to` (un teléfono) o en `recipient` (un BSUID): Meta pide el BSUID en `recipient`.
 * Un teléfono nunca lleva punto, así que no hay ambigüedad.
 */
export function conDestinatario(cuerpo: Record<string, unknown>, para: string): Record<string, unknown> {
  const c = { ...cuerpo };
  if (esBsuid(para)) c["recipient"] = para;
  else c["to"] = para;
  return c;
}

/**
 * LOS DATOS DE UN NÚMERO EN META (el nombre verificado y el teléfono visible).
 *
 * Es lo que llena el estado de los números (para saber de dónde sale cada uno). Si Meta no contesta, se devuelve
 * `null` y el número se queda con lo que ya se sabía: el bot nunca se calla por esto.
 */
export async function consultarNumeroMeta(
  version: string,
  tokenPara: (iphone: string) => string,
  iphone: string,
  opciones?: { fetch?: typeof fetch },
): Promise<{ display: string | null; nombre: string | null } | null> {
  const pedir = opciones?.fetch ?? fetch;
  try {
    const res = await pedir(
      `https://graph.facebook.com/${version}/${iphone}?fields=verified_name,display_phone_number`,
      { headers: { authorization: `Bearer ${tokenPara(iphone)}` }, signal: AbortSignal.timeout(10_000) },
    );
    if (!res.ok) return null;
    const json = await res.json().catch(() => ({})) as Record<string, any>;
    const nombre = json?.["verified_name"] ? String(json["verified_name"]).slice(0, 120) : null;
    const display = json?.["display_phone_number"] ? String(json["display_phone_number"]).slice(0, 40) : null;
    if (!nombre && !display) return null;
    return { display, nombre };
  } catch {
    return null;
  }
}

/** Cuerpo de un texto libre (solo dentro de la ventana de 24 h). */
export function cuerpoTexto(para: string, texto: string, responderA?: string | null): Record<string, unknown> {
  const c: Record<string, unknown> = { messaging_product: "whatsapp", recipient_type: "individual", type: "text", text: { preview_url: false, body: texto } };
  if (responderA) c["context"] = { message_id: responderA };
  return conDestinatario(c, para);
}

/**
 * EL MEDIO YA SUBIDO A META: una imagen, un audio, un video, un sticker o un documento.
 *
 * POR QUÉ: WhatsApp NO acepta el archivo en el mensaje. Los bytes se suben antes a Meta
 * (POST /{phone_number_id}/media, ver `crearSubidorMedio`) y el mensaje lleva el `media_id`.
 * Si se mandara la URL del API, Meta la descarga con SUS servidores (que no alcanzan 127.0.0.1) y
 * el mensaje queda con «Media upload error»: el wamid sale pero el cliente nunca lo ve.
 */
export function cuerpoMedio(
  para: string,
  tipo: "image" | "audio" | "video" | "sticker" | "document",
  mediaId: string,
  pie?: string | null,
  nombre?: string | null,
): Record<string, unknown> {
  const medio: Record<string, unknown> = { id: mediaId };
  // El sticker no admite pie (Meta lo rechaza) y el documento necesita el nombre del archivo.
  if (pie && tipo !== "sticker") medio["caption"] = pie;
  if (tipo === "document" && nombre) medio["filename"] = nombre;
  return conDestinatario({ messaging_product: "whatsapp", recipient_type: "individual", type: tipo, [tipo]: medio }, para);
}

/** Cuerpo de una imagen (el QR del pago). */
export function cuerpoImagen(para: string, mediaId: string, pie?: string | null): Record<string, unknown> {
  return cuerpoMedio(para, "image", mediaId, pie);
}

/** Cuerpo de un enlace con botones (el que acompaña al link de pago). */
export function cuerpoEnlace(para: string, url: string, texto?: string | null): Record<string, unknown> {
  const cuerpo: Record<string, unknown> = { messaging_product: "whatsapp", recipient_type: "individual", type: "interactive", interactive: { type: "cta_url", body: { text: texto ?? url }, action: { name: "cta_url", parameters: { display_text: "Abrir el link de pago", url } } } };
  return conDestinatario(cuerpo, para);
}

/** Cuerpo de unos botones de respuesta. */
export function cuerpoBotones(para: string, texto: string, botones: { id?: string; titulo: string }[]): Record<string, unknown> {
  const cuerpo: Record<string, unknown> = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: texto },
      action: { buttons: botones.slice(0, 3).map((b, i) => ({ type: "reply", reply: { id: b.id ?? String(i + 1), title: b.titulo.slice(0, 20) } })) },
    },
  };
  return conDestinatario(cuerpo, para);
}

/** Cuerpo de una lista de opciones. */
export function cuerpoLista(para: string, texto: string, secciones: { titulo?: string; filas: { id?: string; titulo: string }[] }[]): Record<string, unknown> {
  const cuerpo: Record<string, unknown> = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: texto },
      action: { sections: secciones.map((s) => ({ title: (s.titulo ?? "Opciones").slice(0, 24), rows: s.filas.slice(0, 10).map((f, i) => ({ id: f.id ?? String(i + 1), title: f.titulo.slice(0, 24) })) })) },
    },
  };
  return conDestinatario(cuerpo, para);
}

/** Cuerpo de una ubicación. */
export function cuerpoUbicacion(para: string, latitud: number, longitud: number, nombre: string, direccion?: string | null): Record<string, unknown> {
  const cuerpo: Record<string, unknown> = { messaging_product: "whatsapp", recipient_type: "individual", type: "location", location: { latitude: latitud, longitude: longitud, name: nombre, ...(direccion ? { address: direccion } : {}) } };
  return conDestinatario(cuerpo, para);
}

/** Cuerpo de una tarjeta de contacto. */
export function cuerpoContacto(para: string, nombre: string, telefonos: string[]): Record<string, unknown> {
  const cuerpo: Record<string, unknown> = { messaging_product: "whatsapp", recipient_type: "individual", type: "contacts", contacts: [{ name: { formatted_name: nombre }, phones: telefonos.map((t) => ({ phone: t, wa_id: t })) }] };
  return conDestinatario(cuerpo, para);
}

/** Cuerpo de una reacción a un mensaje. */
export function cuerpoReaccion(para: string, idMensaje: string, emoji: string): Record<string, unknown> {
  return conDestinatario({ messaging_product: "whatsapp", recipient_type: "individual", type: "reaction", reaction: { message_id: idMensaje, emoji } }, para);
}

/** Los bytes de un contenido multimedia: acepta el data URL (`data:image/png;base64,...`) o base64 pelado. */
export function bytesDeContenido(contenido: string): Uint8Array<ArrayBuffer> | null {
  const bruto = String(contenido ?? "").trim();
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
function nombreDeArchivo(mime: string): string {
  const ext = mime.split("/")[1]?.split(";")[0]?.trim() || "bin";
  return "archivo." + (ext === "jpeg" ? "jpg" : ext);
}

/** El mime de un contenido multimedia (del data URL o del que le digan). */
export function mimeDeContenido(contenido: string, porDefecto = "application/octet-stream"): string {
  const m = /^data:([^;,]+)/i.exec(String(contenido ?? "").trim());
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
export function crearSubidorMedio(version: string, tokenPara: (iphone: string) => string, opciones: { fetch?: typeof fetch } = {}): SubidorMedio {
  const pedir = opciones.fetch ?? fetch;
  return async (iphone, bytes, mime) => {
    const token = tokenPara(iphone);
    let res: Response;
    try {
      // Meta pide MULTIPART con `messaging_product`, `type` y `file` (no cabeceras: con cabeceras
      // responde «(#100) The parameter messaging_product is required»).
      const formulario = new FormData();
      formulario.append("messaging_product", "whatsapp");
      formulario.append("type", mime);
      formulario.append("file", new Blob([bytes as unknown as BlobPart], { type: mime }), nombreDeArchivo(mime));
      res = await pedir(`https://graph.facebook.com/${version}/${iphone}/media`, {
        method: "POST",
        headers: { "authorization": `Bearer ${token}` },
        body: formulario,
        signal: AbortSignal.timeout(60_000),
      });
    } catch (e) {
      return { ok: false, id: null, error: `red: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300) };
    }
    const texto = await res.text();
    let datos: any = {};
    try {
      datos = texto ? JSON.parse(texto) : {};
    } catch {
      datos = { error: texto.slice(0, 200) };
    }
    if (!res.ok) {
      const motivo = datos?.error?.message ?? datos?.error ?? `Meta respondió ${res.status}`;
      return { ok: false, id: null, error: String(motivo).slice(0, 300) };
    }
    const id = String(datos?.id ?? "");
    if (!id) return { ok: false, id: null, error: "Meta no devolvió el media_id" };
    // Subida por partes: si Meta dice que le falta el final, se cierra con el último POST.
    const recibido = Number(datos?.file_offset ?? bytes.length);
    if (datos?.file_offset !== undefined && recibido < bytes.length) {
      try {
        const fin = await pedir(`https://graph.facebook.com/${version}/${id}`, {
          method: "POST",
          headers: { "authorization": `Bearer ${token}`, "file_offset": String(bytes.length), "type": mime },
          body: new Uint8Array(0),
          signal: AbortSignal.timeout(30_000),
        });
        if (!fin.ok) return { ok: false, id: null, error: `Meta no cerró la subida: ${fin.status}` };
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
export function crearDescargadorMedio(version: string, tokenPara: (iphone: string) => string, opciones: { fetch?: typeof fetch } = {}): DescargadorMedio {
  const pedir = opciones.fetch ?? fetch;
  return async (iphone, mediaId) => {
    const token = tokenPara(iphone);
    try {
      const res = await pedir(`https://graph.facebook.com/${version}/${mediaId}`, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        const cuerpo = await res.text().catch(() => "");
        return { ok: false, bytes: new Uint8Array(0), mime: null, error: `meta ${res.status}: ${cuerpo.slice(0, 200)}`.trim() };
      }
      const datos = (await res.json().catch(() => ({}))) as { url?: string; mime_type?: string };
      if (!datos.url) return { ok: false, bytes: new Uint8Array(0), mime: datos.mime_type ?? null, error: "meta no dio la url del medio" };
      const bin = await pedir(datos.url, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(60_000),
      });
      if (!bin.ok) return { ok: false, bytes: new Uint8Array(0), mime: datos.mime_type ?? null, error: `descarga ${bin.status}` };
      const bytes = new Uint8Array(await bin.arrayBuffer());
      if (!bytes.length) return { ok: false, bytes, mime: datos.mime_type ?? null, error: "el medio vino vacío" };
      return { ok: true, bytes, mime: datos.mime_type ?? null, error: null };
    } catch (e) {
      return { ok: false, bytes: new Uint8Array(0), mime: null, error: `red: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300) };
    }
  };
}

/** Cuerpo de una plantilla aprobada (sirve fuera de la ventana). */
export function cuerpoPlantilla(para: string, nombre: string, idioma: string, parametros: string[] = []): Record<string, unknown> {
  const components = parametros.length ? [{ type: "body", parameters: parametros.map((t) => ({ type: "text", text: t })) }] : [];
  return conDestinatario({ messaging_product: "whatsapp", type: "template", template: { name: nombre, language: { code: idioma }, components } }, para);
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

/** Cuerpo de «leído + escribiendo…» de un entrante (cortesía: si falla, no pasa nada). */
export function cuerpoLeido(wamid: string): Record<string, unknown> {
  return { messaging_product: "whatsapp", status: "read", message_id: wamid, typing_indicator: { type: "text" } };
}

/** Parte un texto largo en trozos de hasta `max` (Meta acepta 4096 caracteres por mensaje), por párrafos. */
export function trocear(texto: string, max = 4000): string[] {
  const trozos: string[] = [];
  let resto = texto.trim();
  while (resto.length > max) {
    const corte = Math.max(resto.lastIndexOf("\n\n", max), resto.lastIndexOf("\n", max), resto.lastIndexOf(" ", max));
    const i = corte > max / 2 ? corte : max;
    trozos.push(resto.slice(0, i).trim());
    resto = resto.slice(i).trim();
  }
  if (resto) trozos.push(resto);
  return trozos;
}
