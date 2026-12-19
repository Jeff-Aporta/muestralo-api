/**
 * central.ts - EL REGISTRO CENTRAL DE LAS CONVERSACIONES (la base de cada app, con el esquema del bus).
 *
 * QUÉ ES: la base de una app del sistema central (`<raiz>/apps/<appid>/db/<appid>.sqlite`; y la del PERFIL
 * para la app `inbox`, la del autor con los bots) con el ESQUEMA ESTÁNDAR del bus (spec §6.8): `hilos` +
 * `com_mensajes` + `whatsapp_mensajes` (la companion con el `wamid` y el `hash` de idempotencia).
 *
 * POR QUÉ EXISTE (y por qué es OTRO registro): el bot guarda lo que pasa en SU base (el plugin `whatsapp`,
 * la del servicio: la tabla de asignación, los contactos, los eventos crudos…). El sistema central quiere,
 * además, que cada conversación quede en la base DE SU APP: así el bus, el CRM y los agentes leen el mismo
 * historial y el `hash` único impide que un mismo mensaje se registre dos veces.
 *
 * CÓMO ESCRIBE: con las MISMAS primitivas que usa el bus (`<perfil>/mensaje/db.mjs`: `abrirBase`,
 * `abrirHilo`, `registrarMensaje`, `actualizarEstado`, `porHash`): el esquema, el `hash` y la idempotencia
 * son los del bus, no una copia. NO se llama a `mensaje enviar` (eso ENVIARÍA: el bot se mandaría a sí mismo
 * y sería un bucle) ni a `mensaje entrar` (exige que el destinatario esté en el registro de identidades del
 * sistema, y un cliente suelto no lo está: la mayoría de los mensajes se quedarían sin registrar).
 *
 * EL FLAG: `WA_BUS_REGISTRO=1` (APAGADO por defecto). Apagado, el bot se comporta EXACTAMENTE igual que antes:
 * no abre ninguna base del sistema central.
 */
import { homedir } from "node:os";
import { join } from "@std/path";
import { pathToFileURL } from "node:url";
import { log } from "./log.ts";
import { logFailure } from "./log.ts";

/** El canal del bus: aquí solo hay WhatsApp (`wpp`). */
const CANAL = "wpp";

/** Un mensaje que se registra en la base central de una app. */
export type InputCentral = {
  /** La app a la que pertenece (el `appid` del bus; `inbox` = la del autor). */
  appid: string;
  /** El destinatario o el remitente (el teléfono o el BSUID): el hilo es por él. */
  destino: string;
  /** De quién a quién (`in` = lo escribió la persona; `out` = lo mandó el bot). */
  direccion: "in" | "out";
  /** El texto del mensaje. */
  texto: string;
  /** El tipo (`text`, `image`…). */
  tipo: string;
  /** El `wamid` de Meta (el id del canal): es lo que hace único al mensaje. */
  wamid: string | null;
  /** El estado (`recibido`, `enviado`, `fallido`…). */
  estado: string;
  /** El error (si lo hubo). */
  error?: string | null;
  /** La fecha original del mensaje (la del webhook o la del envío). */
  fhcre?: string;
  /**
   * La clave de idempotencia (obligatoria): con ella, el `hash` es el mismo y el mensaje NO se duplica.
   * Lo normal es el `wamid`; si no hay (un envío que falló), el id del mensaje en la base del bot.
   */
  ref: string;
};

/** Lo que devuelve el registro central. */
export type CentralResult = {
  ok: boolean;
  appid: string;
  /** La base donde se registró (o `null` si no hay base para esa app). */
  base: string | null;
  /** El `hash` de idempotencia del mensaje. */
  hash: string;
  /** Si el mensaje ya estaba (no se escribió de nuevo). */
  repetido: boolean;
  error: string | null;
};

/** El servicio de registro central (si el flag está apagado, no hace nada). */
export type RegistroCentral = {
  /** Si el registro está ENCENDIDO. */
  activo: boolean;
  /** La base de una app (la del repo de la app; la del perfil para `inbox`). */
  baseDe(appid: string): string | null;
  /** Registra un mensaje (saliente o entrante) en la base de la app. */
  registrar(e: InputCentral): Promise<CentralResult>;
};

/** Las primitivas del bus (el perfil instalado): el esquema y la idempotencia son los suyos. */
type PrimitivasBus = {
  abrirBase: (route: string) => { db: unknown; route: string };
  abrirHilo: (
    db: unknown,
    o: { appid: string; canal: string; destino: string; hilo?: string | null; nombre?: string },
  ) => string;
  registrarMensaje: (
    db: unknown,
    o: {
      appid: string;
      canal: string;
      clave: string;
      direccion: string;
      texto: string;
      tipo: string;
      iusuario?: string | null;
      hash: string;
      idExterno?: string | null;
    },
  ) => { id: number; imensaje: string; hash: string; key: string };
  actualizarEstado: (
    db: unknown,
    canal: string,
    id: number,
    state: string,
    idExternal?: string | null,
    failure?: string | null,
  ) => void;
  porHash: (db: unknown, canal: string, hash: string) => { companion: unknown; mensaje: unknown } | null;
  hashMensaje: (o: {
    appid: string;
    canal: string;
    destino: string;
    ref: string | null;
    texto?: string;
    ahora?: string;
  }) => string;
};

let primitivasCache: PrimitivasBus | null = null;
let primitivasIntentadas = false;

/** El perfil instalado (donde vive el bus). */
export function dirProfile(): string {
  const propio = Deno.env.get("SISTEMA_PERFIL_DIR")?.trim();
  if (propio) return propio;
  return join(homedir(), ".dsh", "profiles", "dsh-chat-assistant");
}

/**
 * Las primitivas del bus (del perfil instalado). Si el perfil no está, no hay registro central:
 * el bot sigue con lo suyo (nadie se queda mudo).
 */
async function primitivas(): Promise<PrimitivasBus | null> {
  if (primitivasCache) return primitivasCache;
  if (primitivasIntentadas) return null;
  primitivasIntentadas = true;
  try {
    const dir = dirProfile();
    const db = await import(pathToFileURL(join(dir, "mensaje", "db.mjs")).href);
    const bus = await import(pathToFileURL(join(dir, "mensaje", "bus.mjs")).href);
    primitivasCache = {
      abrirBase: db.abrirBase,
      abrirHilo: db.abrirHilo,
      registrarMensaje: db.registrarMensaje,
      actualizarEstado: db.actualizarEstado,
      porHash: db.porHash,
      hashMensaje: bus.hashMensaje,
    } as unknown as PrimitivasBus;
    return primitivasCache;
  } catch (e) {
    logFailure("bus_no_disponible", e, { perfil: dirProfile() });
    return null;
  }
}

/**
 * LA BASE DE UNA APP.
 *
 * - `inbox`: la base del PERFIL (`<perfil>/datos/sistema.sqlite`): la conversación del autor con los bots.
 * - Las demás: la base de SU repo (`<raiz>/apps/<appid>/db/<appid>.sqlite`). Es el estándar (spec §4.2).
 * - `WA_BUS_BASE_<APPID>` la pisa (por si la base de una app vive en otro repo).
 */
export function routeBaseOfApp(appid: string, raiz: string): string {
  const key = `WA_BUS_BASE_${appid.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
  const propia = Deno.env.get(key)?.trim();
  if (propia) return propia;
  if (appid === "inbox") return join(dirProfile(), "datos", "sistema.sqlite");
  return join(raiz, "apps", appid, "db", `${appid}.sqlite`);
}

/**
 * EL `APPID` DE UN MENSAJE: la app que atiende el número (el mismo criterio de siempre: la app asignada al
 * número; si no hay, la genérica). La conversación CON EL AUTOR es la del `inbox`.
 */
export function appidCentral(
  app: string | null | undefined,
  destino: string,
  op: { appGenerica: string; roots: string[] },
): string {
  const phone = String(destino ?? "").replace(/\D/g, "");
  if (phone && op.roots.some((r) => r.replace(/\D/g, "") === phone)) return "inbox";
  return String(app ?? "").trim() || op.appGenerica;
}

/** Crea el registro central. Con `activo: false`, no hace nada (el bot sigue igual que antes). */
export function createCentralRegistry(op: { activo: boolean; raiz: string }): RegistroCentral {
  const baseOf = (appid: string): string | null => {
    const id = String(appid ?? "").trim();
    if (!id) return null;
    return routeBaseOfApp(id, op.raiz);
  };

  const register = async (e: InputCentral): Promise<CentralResult> => {
    const base = baseOf(e.appid);
    if (!base) {
      return { ok: false, appid: e.appid, base: null, hash: "", repetido: false, error: "no hay base para esta app" };
    }
    const p = await primitivas();
    if (!p) {
      return {
        ok: false,
        appid: e.appid,
        base,
        hash: "",
        repetido: false,
        error: "el bus no está instalado (no hay esquema del sistema central)",
      };
    }
    const hash = p.hashMensaje({
      appid: e.appid,
      canal: CANAL,
      destino: e.destino,
      ref: e.ref,
      texto: e.texto,
      ahora: e.fhcre ?? new Date().toISOString(),
    });
    let db: unknown = null;
    try {
      const abierta = p.abrirBase(base);
      db = abierta.db;
      // LA IDEMPOTENCIA: si ese `hash` ya está, el mensaje ya se registró (no se escribe de nuevo).
      const previo = p.porHash(db, CANAL, hash);
      if (previo?.mensaje) {
        const id = Number((previo.mensaje as { id?: number }).id ?? 0);
        if (id) p.actualizarEstado(db, CANAL, id, e.estado, e.wamid, e.error ?? null);
        (db as { close?: () => void }).close?.();
        return { ok: true, appid: e.appid, base, hash, repetido: true, error: null };
      }
      const key = p.abrirHilo(db, { appid: e.appid, canal: CANAL, destino: e.destino, hilo: null });
      const m = p.registrarMensaje(db, {
        appid: e.appid,
        canal: CANAL,
        clave: key,
        direccion: e.direccion,
        texto: e.texto,
        tipo: e.tipo,
        hash,
      });
      p.actualizarEstado(db, CANAL, m.id, e.estado, e.wamid, e.error ?? null);
      (db as { close?: () => void }).close?.();
      return { ok: true, appid: e.appid, base, hash, repetido: false, error: null };
    } catch (err) {
      try {
        (db as { close?: () => void }).close?.();
      } catch {
        /* ya cerrada */
      }
      logFailure("registro_central_error", err, { appid: e.appid, base });
      return { ok: false, appid: e.appid, base, hash, repetido: false, error: String(err) };
    }
  };

  if (!op.activo) {
    log("registro_central_apagado", { raiz: op.raiz });
    return {
      activo: false,
      baseDe: baseOf,
      registrar: async (e) => ({
        ok: false,
        appid: e.appid,
        base: baseOf(e.appid),
        hash: "",
        repetido: false,
        error: "el registro central está apagado (WA_BUS_REGISTRO=0)",
      }),
    };
  }
  log("registro_central_encendido", { raiz: op.raiz });
  return { activo: true, baseDe: baseOf, registrar: register };
}
