/**
 * EL ACCESO POR ENLACE: entrar (o registrarse) con un enlace de UN SOLO USO que vive 15 minutos.
 *
 * QUÉ GARANTIZA (el QUÉ está en `specs/prueba-app.md`):
 *   - El enlace lo MINA la API (`POST /acceso/enlace`): el bot NUNCA inventa un enlace.
 *   - El enlace lleva el fragmento `#u-login-<codigo>`: el fragmento no viaja al servidor (no sale en los
 *     registros del navegador ni del proxy). El bot manda el enlace TAL COMO lo da la API.
 *   - Es de UN SOLO USO y CADUCA a los 15 MINUTOS: la API lo dice así y el bot lo repite al cliente.
 *   - Si la persona ya tenía cuenta, entra con esa; si no, la cuenta se crea al abrir el enlace (la API lo
 *     decide): el bot no promete cuentas ni credenciales.
 *   - Si la API no da el enlace, el bot lo dice con honestidad: NUNCA manda un enlace inventado.
 */
import type { ClienteCrm } from "../payments/crm-api.ts";
import { logError } from "../core/log.ts";

/** El enlace de acceso que devuelve la API. */
export type EnlaceAcceso = {
  /** El código del enlace (el del fragmento). */
  codigo: string;
  /** El fragmento (`#u-login-000007`). */
  fragmento: string;
  /** El enlace que se comparte (el front + el fragmento). */
  url: string;
  /** Cuándo caduca. */
  expira?: string | null;
  /** Cuántos minutos vive (15). */
  expira_en_minutos?: number | null;
  /** La persona del enlace (y si ya tenía cuenta). */
  usuario?: { iusuario?: string; nombre?: string | null; telefono?: string | null; existed?: boolean } | null;
};

/** El cliente del acceso por enlace (el que habla con la API). */
export type ClienteAcceso = {
  /** ¿Hay API configurada? */
  hay: boolean;
  /** Pide un enlace de acceso para un teléfono (y, si se sabe, su nombre). */
  pedirEnlace: (p: { telefono: string; nombre?: string | null; iapp?: string | null }) => Promise<EnlaceAcceso>;
  /** El texto que se manda por WhatsApp con el enlace. */
  textoEnlace: (enlace: EnlaceAcceso, app?: { nombre?: string | null } | null) => string;
};

/** Los minutos que vive el enlace (los del autor: 15). */
export const MINUTOS_ACCESO = 15;

/** Lo que se dice cuando la API no puede dar el enlace. */
export const TEXTO_SIN_ACCESO =
  "Ahora mismo no he podido generar tu enlace de acceso: inténtalo otra vez en un rato y te lo mando.";

/** El texto del enlace (para WhatsApp): el enlace, que es de un solo uso, y cuánto vive. */
export function textoDeAcceso(enlace: EnlaceAcceso, app?: { nombre?: string | null } | null): string {
  const nombre = String(app?.nombre ?? "").trim();
  const minutos = Number(enlace.expira_en_minutos ?? MINUTOS_ACCESO) || MINUTOS_ACCESO;
  const partes: string[] = [];
  partes.push(`Te dejo tu acceso${nombre ? ` a ${nombre}` : ""} (es de un solo uso y dura ${minutos} minutos):`);
  // El enlace va solo en su línea (sin punto detrás): así se copia tal cual.
  partes.push(enlace.url);
  if (enlace.usuario?.existed === false) {
    partes.push("Si no tienes cuenta, al abrirlo te la creamos.");
  }
  return partes.join("\n");
}

/** Crea el cliente del acceso por enlace sobre el cliente de la API. */
export function crearClienteAcceso(crm: ClienteCrm): ClienteAcceso {
  return {
    hay: crm.hay,
    async pedirEnlace(p) {
      const cuerpo: Record<string, unknown> = { telefono: p.telefono };
      if (p.nombre) cuerpo["nombre"] = p.nombre;
      const r = await crm.pedir("/acceso/enlace", { metodo: "POST", cuerpo, iapp: p.iapp ?? null });
      const e = (r?.enlace ?? r ?? {}) as Record<string, any>;
      const codigo = String(e.codigo ?? "").trim();
      const fragmento = String(e.fragmento ?? (codigo ? `#u-login-${codigo}` : "")).trim();
      const url = String(e.url ?? "").trim();
      if (!url) throw new Error("la API no devolvio el enlace de acceso");
      return {
        codigo,
        fragmento,
        url,
        expira: e.expira ?? null,
        expira_en_minutos: Number(e.expira_en_minutos ?? MINUTOS_ACCESO) || MINUTOS_ACCESO,
        usuario: (e.usuario ?? null) as EnlaceAcceso["usuario"],
      };
    },
    textoEnlace(enlace, app) {
      return textoDeAcceso(enlace, app);
    },
  };
}

/** El cliente que no puede dar enlaces (sin API): lo dice, no inventa nada. */
export function clienteAccesoVacio(): ClienteAcceso {
  return {
    hay: false,
    async pedirEnlace() {
      throw new Error("no hay API de api-crm configurada (WA_CRM_API)");
    },
    textoEnlace() {
      return TEXTO_SIN_ACCESO;
    },
  };
}

/** Un acceso que falla (la API no lo da): el bot lo dice con honestidad. */
export function textoDeFalloAcceso(e: unknown): string {
  logError("acceso_error", e);
  return TEXTO_SIN_ACCESO;
}
