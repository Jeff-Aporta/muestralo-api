/**
 * EL PERFIL DEL NEGOCIO DE WHATSAPP (la Graph API de Meta).
 *
 * POR QUÉ ESTE MÓDULO: el CRM (`api-crm`) no tiene el token de Meta; el bot sí. El CRM pide el perfil
 * del número de la empresa por `GET /perfil-negocio?phoneId=…` y lo cambia por `POST /perfil-negocio`.
 * Aquí se habla con `/{phoneId}/whatsapp_business_profile` y con `/{phoneId}` (los datos del número).
 *
 * LOS ERRORES (lo que el CRM traduce):
 *   - un número que este servicio no conoce, o un campo que no vale → 400 (es del usuario);
 *   - una caída o un rechazo de Meta → 502 (es de Meta). El motivo NUNCA lleva el token.
 *
 * NADA SE MANDA A META DE VERDAD SIN QUE LO PIDAN: este módulo solo escribe cuando el CRM manda un
 * `POST` con el perfil nuevo (y la foto, si la manda).
 */
import { z } from "zod";
import { schemaBusinessNumber, schemaBusinessProfileMeta } from "../core/schemas.ts";
import type { BusinessNumber, BusinessProfile, BusinessProfileMeta, ResultBusinessProfile, BusinessProfileService } from "../core/schemas.ts";

/** La Graph API de Meta (el pin de versión lo pone la configuración del bot). */
const BASE_GRAPH = "https://graph.facebook.com";

/** Los campos del perfil del negocio que se piden a Meta. */
const PROFILE_FIELDS = "about,address,description,email,websites,vertical,profile_picture_url";

/** Los datos del número que se piden a Meta (el nombre verificado y la calidad). */
const NUMBER_FIELDS = "display_phone_number,verified_name,quality_rating";

/** Lo que devuelve Meta (un objeto con `data` y, si falla, `error`). */
const schemaMeta = z.object({
  data: z.array(z.unknown()).optional(),
  error: z.object({ message: z.string(), code: z.number().optional() }).optional(),
});

/** La app del token, la subida abierta (`id`) o el archivo ya subido (`h`). */
const schemaUpload = z.object({ id: z.string().optional(), h: z.string().optional() });

/** Las opciones del servicio (la versión de la Graph API, el token de cada número y los números conocidos). */
export type OpcionesBusinessProfile = {
  /** La versión de la Graph API (`v25.0`). */
  version: string;
  /** El token de Meta de cada número (el del secrets.json o `WA_TOKEN`). */
  tokenFor: (phoneId: string) => string;
  /** Los `phone_number_id` que este servicio conoce. */
  numeros: readonly string[];
  /** La base de la Graph API (en las pruebas, un doble local). */
  baseUrl?: string;
  /** El `fetch` (en las pruebas, uno propio). */
  fetch?: typeof fetch;
};

/** Los bytes de una imagen en base64 (acepta el `data:` URL que usan algunos clientes). */
function bytesOfBase64(datos: string): Uint8Array<ArrayBuffer> {
  const limpio = datos.includes(",") ? datos.slice(datos.indexOf(",") + 1) : datos;
  const binario = atob(limpio);
  // El buffer es propio (`ArrayBuffer`, no `SharedArrayBuffer`): lo exige el `Blob` de la foto.
  const bytes = new Uint8Array(new ArrayBuffer(binario.length));
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
  return bytes;
}

/** El motivo de un error de Meta (su message; nunca el token). */
function motivoDeMeta(json: unknown, http: number): string {
  const parsed = schemaMeta.safeParse(json);
  const message = parsed.success ? parsed.data.error?.message : undefined;
  return (message ? `Meta: ${message}` : `Meta respondió ${http}`).slice(0, 300);
}

/**
 * EL SERVICIO DEL PERFIL DEL NEGOCIO.
 *
 * `numeros` son los `phone_number_id` conocidos: uno que no está ahí no se toca (ni se busca).
 */
export function createBusinessProfileService(options: OpcionesBusinessProfile): BusinessProfileService {
  const base = (options.baseUrl ?? BASE_GRAPH).replace(/\/+$/, "");
  const pedir = options.fetch ?? fetch;

  /** Una llamada al nodo del número. */
  const meta = (phoneId: string, path: string, init: RequestInit) => graph(phoneId, `/${phoneId}${path}`, init);

  /** Una llamada a la Graph API con el token del número: o el JSON de Meta, o el motivo del fallo. */
  const graph = async (phoneId: string, path: string, init: RequestInit, scheme: "Bearer" | "OAuth" = "Bearer"): Promise<{ ok: true; json: unknown } | { ok: false; error: string }> => {
    let token = "";
    try {
      token = options.tokenFor(phoneId);
    } catch {
      token = "";
    }
    if (!token) return { ok: false, error: `este servicio no tiene token de Meta para el número ${phoneId}` };
    let res: Response;
    try {
      res = await pedir(`${base}/${options.version}${path}`, {
        ...init,
        headers: { authorization: `${scheme} ${token}`, ...(init.headers ?? {}) },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      return { ok: false, error: `Meta no respondió: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300) };
    }
    const text = await res.text();
    let json: unknown = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = {};
    }
    if (!res.ok) return { ok: false, error: motivoDeMeta(json, res.status) };
    return { ok: true, json };
  };

  /** El perfil del negocio tal como lo tiene Meta ahora. */
  const readProfile = async (phoneId: string): Promise<{ ok: true; perfil: BusinessProfileMeta } | { ok: false; error: string }> => {
    const r = await meta(phoneId, `/whatsapp_business_profile?fields=${PROFILE_FIELDS}`, { method: "GET" });
    if (!r.ok) return { ok: false, error: r.error };
    const parsed = schemaMeta.safeParse(r.json);
    const first = parsed.success && parsed.data.data ? parsed.data.data[0] : undefined;
    const perfil = schemaBusinessProfileMeta.safeParse(first ?? {});
    if (!perfil.success) return { ok: false, error: "Meta devolvió un perfil que no se entiende" };
    return { ok: true, perfil: perfil.data };
  };

  /** Los datos del número (el nombre verificado, el teléfono y la calidad). */
  const readNumber = async (phoneId: string): Promise<{ ok: true; numero: BusinessNumber } | { ok: false; error: string }> => {
    const r = await meta(phoneId, `?fields=${NUMBER_FIELDS}`, { method: "GET" });
    if (!r.ok) return { ok: false, error: r.error };
    const parsed = schemaBusinessNumber.safeParse(r.json);
    if (!parsed.success) return { ok: false, error: "Meta devolvió datos del número que no se entienden" };
    return { ok: true, numero: parsed.data };
  };

  /** Los dos juntos (lo que el CRM recibe: el perfil y los datos del número). */
  const read = async (phoneId: string): Promise<ResultBusinessProfile> => {
    const p = await readProfile(phoneId);
    if (!p.ok) return { ok: false, status: 502, error: p.error };
    const n = await readNumber(phoneId);
    if (!n.ok) return { ok: false, status: 502, error: n.error };
    return { ok: true, perfil: p.perfil, numero: n.numero };
  };

  /** El cuerpo que se manda a Meta (solo los campos que cambian; la categoría vacía no se manda). */
  const profileBody = (perfil: BusinessProfile): Record<string, unknown> => {
    const cuerpo: Record<string, unknown> = { messaging_product: "whatsapp" };
    if (perfil.about !== undefined) cuerpo["about"] = perfil.about;
    if (perfil.address !== undefined) cuerpo["address"] = perfil.address;
    if (perfil.description !== undefined) cuerpo["description"] = perfil.description;
    if (perfil.email !== undefined) cuerpo["email"] = perfil.email;
    if (perfil.websites !== undefined) cuerpo["websites"] = perfil.websites;
    if (perfil.vertical !== undefined && perfil.vertical !== "") cuerpo["vertical"] = perfil.vertical;
    return cuerpo;
  };

  /**
   * La FOTO, como la pide Meta: se abre una subida en la app del token, se suben los bytes y el identificador que sale
   * (`h`) va en el perfil. Mandar el archivo directo al perfil contesta «success» y no cambia nada.
   */
  const uploadPhoto = async (phoneId: string, foto: NonNullable<BusinessProfile["foto"]>): Promise<string | null> => {
    const bytes = bytesOfBase64(foto.datos);
    const app = await graph(phoneId, "/app?fields=id", { method: "GET" });
    if (!app.ok) return app.error;
    const appId = schemaUpload.safeParse(app.json).data?.id;
    if (!appId) return "Meta no dijo a qué app pertenece el token";
    const query = new URLSearchParams({ file_name: foto.nombre ?? "perfil", file_length: String(bytes.length), file_type: foto.mime });
    const session = await graph(phoneId, `/${appId}/uploads?${query}`, { method: "POST" });
    if (!session.ok) return session.error;
    const upload = schemaUpload.safeParse(session.json).data?.id;
    if (!upload?.startsWith("upload:")) return "Meta no abrió la subida de la foto";
    const sent = await graph(phoneId, `/${upload}`, { method: "POST", headers: { file_offset: "0", "content-type": "application/octet-stream" }, body: bytes }, "OAuth");
    if (!sent.ok) return sent.error;
    const handle = schemaUpload.safeParse(sent.json).data?.h;
    if (!handle) return "Meta recibió la foto y no devolvió su identificador";
    const r = await meta(phoneId, "/whatsapp_business_profile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messaging_product: "whatsapp", profile_picture_handle: handle }) });
    return r.ok ? null : r.error;
  };

  /** Cambia el perfil del negocio y devuelve cómo quedó (releyéndolo de Meta). */
  const write = async (phoneId: string, perfil: BusinessProfile): Promise<ResultBusinessProfile> => {
    const cuerpo = profileBody(perfil);
    const campos = Object.keys(cuerpo).filter((k) => k !== "messaging_product");
    if (campos.length) {
      const r = await meta(phoneId, "/whatsapp_business_profile", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(cuerpo),
      });
      if (!r.ok) return { ok: false, status: 502, error: r.error };
    }
    if (perfil.foto) {
      const fallo = await uploadPhoto(phoneId, perfil.foto);
      if (fallo) return { ok: false, status: 502, error: fallo };
    }
    return await read(phoneId);
  };

  return { numeros: options.numeros, read, write };
}
