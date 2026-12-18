/**
 * LA IDENTIDAD DE QUIEN ESCRIBE: el mapa usuario↔apps y el nombre (primero y actualizado en todo el sistema).
 *
 * QUÉ GARANTIZA (el QUÉ está en `specs/prueba-app.md`):
 *   - De cada persona se sabe QUÉ apps del sistema puede usar (con su alcance) y en qué empresas trabaja: ese
 *     mapa lo consulta la API (`GET /sistema/permisos/{usuario}`), no el bot. El bot no inventa apps.
 *   - El NOMBRE VA PRIMERO: cuando el bot habla de la persona, dice su nombre; y siempre hay nombre (si no se
 *     sabe, se dice uno: nunca en blanco).
 *   - CAMBIAR EL NOMBRE lo actualiza en todo el sistema: el bot pide a la API que lo guarde (el perfil del CRM
 *     y el índice compartido); la API decide si puede y devuelve a quién le llegó (`propagado`).
 *   - Si la API NO confirma, el bot NO dice que el nombre quedó guardado: lo usa en la conversación y sigue.
 */
import type { ClienteCrm } from "../payments/crm-api.ts";
import { logError } from "../core/log.ts";

/** Una app del mapa (con su nombre: quien lee no tiene que adivinar el id de la app). */
export type AppDelMapa = { iapp: string; nombre?: string; alcance?: string };

/** La persona, tal como la ve el sistema. */
export type PersonaSistema = {
  /** El id de la persona en el registro del sistema. */
  iusuario: string;
  /** SU NOMBRE (lo primero: el plano que ve toda la familia). */
  nombre: string;
  /** `root` | `subroot` | `anonimo`. */
  rol: string;
  /** `activo` | … */
  estado?: string;
  /** Las apps del sistema que puede usar (con su nombre). */
  apps: AppDelMapa[];
  /** Sus identidades (canal + id externo). */
  identidades?: { canal: string; tipo?: string; id_externo: string }[];
  /** Las empresas del CRM en las que trabaja (con su rol). */
  empresas?: { iempresa: string; nombre?: string; rol?: string }[];
};

/** Lo que devuelve el cambio de nombre. */
export type CambioNombre = {
  /** Si quedó guardado. */
  ok: boolean;
  /** A quién le llegó el nombre nuevo (`crm`: el perfil del CRM; `rag`: el índice compartido). */
  propagado?: { crm?: boolean; rag?: boolean };
  /** Por qué no se pudo (si no se pudo). */
  error?: string;
};

/** El cliente de la identidad (el que habla con la API). */
export type ClienteIdentidad = {
  /** ¿Hay API configurada? */
  hay: boolean;
  /** El mapa de una persona (por su id o su teléfono). `null` si no está en el registro del sistema. */
  persona: (iusuario: string) => Promise<PersonaSistema | null>;
  /** Pide que se guarde el nombre nuevo de una persona. */
  cambiarNombre: (iusuario: string, nombre: string) => Promise<CambioNombre>;
};

/**
 * EL NOMBRE, VALIDADO POR SU FORMA (no por frases de un idioma): de 1 a 3 palabras hechas solo de letras (de
 * cualquier alfabeto), apóstrofos o guiones, de 2 a 40 caracteres cada una. La EXTRACCIÓN («me llamo Ana», «my name
 * is John», «je m'appelle Pierre») la hace el sub-agente de la rama del nombre; aquí solo se comprueba que lo que
 * devolvió parece un nombre (y se capitaliza). `null` si no lo parece.
 */
export function nombreValido(texto: unknown): string | null {
  const palabras = String(texto ?? "").trim().split(/\s+/).filter(Boolean);
  if (!palabras.length || palabras.length > 3) return null;
  if (!palabras.every((w) => /^[\p{L}][\p{L}'’-]{1,39}$/u.test(w))) return null;
  return palabras.map((w) => w.charAt(0).toLocaleUpperCase() + w.slice(1)).join(" ");
}

/** Convierte lo que devuelve la API en la persona (con el nombre primero y con las apps con su nombre). */
export function personaDe(r: any): PersonaSistema | null {
  if (!r || typeof r !== "object") return null;
  const iusuario = String(r.iusuario ?? "").trim();
  const nombre = String(r.nombre ?? "").trim();
  const apps = Array.isArray(r.apps)
    ? r.apps.map((a: any) => ({
      iapp: String(a?.iapp ?? "").trim(),
      nombre: String(a?.nombre ?? "").trim() || String(a?.iapp ?? "").trim(),
      alcance: String(a?.alcance ?? "").trim() || undefined,
    })).filter((a: AppDelMapa) => !!a.iapp)
    : [];
  if (!iusuario && !nombre) return null;
  return {
    iusuario,
    nombre,
    rol: String(r.rol ?? "anonimo").trim() || "anonimo",
    estado: r.estado ? String(r.estado) : undefined,
    apps,
    identidades: Array.isArray(r.identidades)
      ? r.identidades.map((i: any) => ({
        canal: String(i?.canal ?? ""),
        tipo: i?.tipo ? String(i.tipo) : undefined,
        id_externo: String(i?.id_externo ?? ""),
      }))
      : undefined,
    empresas: Array.isArray(r.empresas)
      ? r.empresas.map((e: any) => ({
        iempresa: String(e?.iempresa ?? ""),
        nombre: e?.nombre ? String(e.nombre) : undefined,
        rol: e?.rol ? String(e.rol) : undefined,
      }))
      : undefined,
  };
}

/** Crea el cliente de la identidad sobre el cliente de la API. */
export function crearClienteIdentidad(crm: ClienteCrm): ClienteIdentidad {
  return {
    hay: crm.hay,
    async persona(iusuario) {
      if (!crm.hay) return null;
      const id = String(iusuario ?? "").trim();
      if (!id) return null;
      try {
        const r = await crm.pedir(`/sistema/permisos/${encodeURIComponent(id)}`);
        return personaDe(r);
      } catch (e) {
        // Quien no está en el registro del sistema no es nadie del sistema: no es un error, es `anonimo`.
        logError("identidad_mapa", e, { iusuario: id });
        return null;
      }
    },
    async cambiarNombre(iusuario, nombre) {
      if (!crm.hay) return { ok: false, error: "no hay API de api-crm configurada (WA_CRM_API)" };
      const id = String(iusuario ?? "").trim();
      const nuevo = String(nombre ?? "").trim();
      if (!id || !nuevo) return { ok: false, error: "falta el usuario o el nombre" };
      try {
        const r = await crm.pedir(`/sistema/usuarios/${encodeURIComponent(id)}`, { metodo: "PUT", cuerpo: { nombre: nuevo } });
        const ok = r?.ok === undefined ? true : r.ok === true;
        return {
          ok,
          propagado: (r?.propagado ?? {}) as { crm?: boolean; rag?: boolean },
          error: ok ? undefined : String(r?.error ?? "la API no guardo el nombre"),
        };
      } catch (e) {
        logError("identidad_nombre", e, { iusuario: id });
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    },
  };
}
