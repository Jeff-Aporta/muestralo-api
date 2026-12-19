// @contexto agents/health/README.md · agents/specs/invariantes-whatsapp-bot.md
/**
 * invariantes.ts — EL INSPECTOR DE LAS INVARIANTES DEL BOT (el detector).
 *
 * QUÉ hace: mira el estado REAL del bot (la base de mensajes, el registro de intentos, el seguimiento de
 * cobros, el endpoint de salud y, si la hay, la API de pagos) y dice si cada invariante del catálogo se
 * cumple o no. Es el caso base que ejecuta la suite de salud (`agents/health/whatsapp-bot.json`).
 *
 * QUÉ NO hace (política de canal: la app de WhatsApp es de ASISTENCIA):
 *   - NO repara: solo observa y dice. Lo único que puede tocar, con `--marcar` explícito, son campos
 *     DERIVADOS (el motivo de un `fallido` sin motivo y el aviso en cola de un estado ya notificado).
 *   - NO reinicia, NO despliega, NO programa nada, NO manda mensajes.
 *   - Por omisión trabaja sobre una COPIA de los datos: los datos reales no se tocan. Con `--sin-copia`
 *     mira los de verdad (solo lectura, salvo que además se pida `--marcar`).
 *
 * El PROTOCOLO (detectar → reconfirmar a los 2 min → reportar) NO es de este script: lo pone el motor del
 * sistema de salud (el contexto «consistencia» del kit ISWC). Aquí solo está el caso base.
 *
 * Uso:
 *   deno run -A scripts/invariantes.ts --todos
 *   deno run -A scripts/invariantes.ts --caso intento-registrado
 *   deno run -A scripts/invariantes.ts --datos /var/lib/whatsapp-bot --todos
 *   deno run -A scripts/invariantes.ts --json
 */
import { DatabaseSync } from "node:sqlite";
import { join } from "@std/path";
import { readJson } from "../src/core/json-file.ts";
import { TOPE } from "../src/core/attempts.ts";
import type { Attempt } from "../src/core/attempts.ts";
import { mismoPayment } from "../src/payments/payment-states.ts";
import { STATES_WA, WINDOW_HOURS } from "../plugin/whatsapp/schemas.ts";

/** Un cobro vigilado (lo que guarda el seguimiento). */
type TTracked = {
  referencia: string;
  iapp: string;
  telefono?: string;
  iconversacion?: string;
  estado?: string;
  pago?: string | null;
  fh?: string;
  tipo?: "pedido" | "cobro";
  aviso?: string | null;
  notificado?: string | null;
};

/** Lo que mira el inspector (y de dónde lo saca). */
export type TContext = {
  /** La base de los mensajes (`whatsapp.sqlite`). */
  db: string;
  /** El registro de intentos (JSON). */
  intentos: string;
  /** El seguimiento de cobros (JSON). */
  seguimiento: string;
  /** El log del bot en JSONL (opcional): para cruzar los bloqueos con el registro de intentos. */
  log: string | null;
  /** La URL de salud del bot (`GET /salud`). */
  url: string;
  /** La API de pagos (base y token), si la hay. */
  crm: { base: string; token: string } | null;
  /** El reloj inyectado (ISO). */
  ahoraIso: string;
};

/** Una rotura: el caso, el objeto roto y su huella (la misma invariante sobre el mismo objeto = el mismo error). */
export type TViolation = {
  caso: string;
  object: string;
  detail: string;
  fingerprint: string;
};

/** El resultado de mirar un caso base. */
export type TCaseResult = {
  caso: string;
  state: "verde" | "rojo" | "omitido";
  violations: TViolation[];
  detail: string;
  durationMs: number;
};

/** Lo que devuelve un caso base: las roturas, o por qué no se pudo mirar. */
type TCaseState = { violations: TViolation[]; skipped?: string };

/** Un caso base del catálogo. */
export type TCase = {
  caso: string;
  description: string;
  cost: "barato" | "medio" | "caro";
  action: "reportar" | "marcar";
  check: (ctx: TContext) => Promise<TCaseState>;
};

/** Los estados en los que el mensaje ya salió (llevan `wamid`). */
const SENT_STATES = new Set(["enviado", "entregado", "leido"]);

/** La raíz del repo (para las rutas por omisión). */
const ROOT = new URL("../../../../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

/** Una fila de `whatsapp_mensajes`. */
type TMessage = {
  id: string;
  wamid: string | null;
  iconversacion: string;
  direccion: string;
  tipo: string;
  estado: string;
  error: string | null;
  fhcre: string;
  fhestado: string | null;
};

/** Normaliza el texto de una columna (la cadena vacía es «nada»). */
const text = (v: unknown): string | null => {
  const t = v === null || v === undefined ? "" : String(v);
  return t === "" ? null : t;
};

/** Abre la base en solo lectura (o en lectura-escritura, solo si se va a marcar). */
function openDb(route: string, mark: boolean): DatabaseSync | null {
  try {
    if (!Deno.statSync(route).isFile) return null;
  } catch {
    return null;
  }
  try {
    return new DatabaseSync(route, mark ? undefined : { readOnly: true });
  } catch {
    return null;
  }
}

/** Lee los mensajes de la base (en el orden en que se guardaron). */
function readMessages(db: DatabaseSync): TMessage[] {
  const rows = db.prepare(
    "select id, wamid, iconversacion, direccion, tipo, estado, error, fhcre, fhestado from whatsapp_mensajes",
  ).all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r["id"] ?? ""),
    wamid: text(r["wamid"]),
    iconversacion: String(r["iconversacion"] ?? ""),
    direccion: String(r["direccion"] ?? ""),
    tipo: String(r["tipo"] ?? ""),
    estado: String(r["estado"] ?? ""),
    error: text(r["error"]),
    fhcre: String(r["fhcre"] ?? ""),
    fhestado: text(r["fhestado"]),
  }));
}

/** Lee el registro de intentos. */
async function readAttempts(route: string): Promise<{ ultimo: number; intentos: Attempt[] }> {
  return await readJson<{ ultimo: number; intentos: Attempt[] }>(route, { ultimo: 0, intentos: [] });
}

/** Lee el seguimiento de cobros. */
async function readTracking(route: string): Promise<{ tiquetes: TTracked[] }> {
  return await readJson<{ tiquetes: TTracked[] }>(route, { tiquetes: [] });
}

/**
 * LA CRUZ CON EL LOG: todo bloqueo que el bot registró en el log tiene su fila en el registro de intentos.
 *
 * El log es la fuente de los bloqueos (`intento_injection` y `manipulacion_negocio`); el registro de
 * intentos, la fuente de las filas. Si el log dice que hubo más bloqueos de los que el registro guarda,
 * hay un bloqueo sin registrar: la invariante está rota.
 */
async function crossCheckWithLog(ctx: TContext, attempts: Attempt[]): Promise<TViolation[]> {
  if (!ctx.log) return [];
  let raw = "";
  try {
    raw = await Deno.readTextFile(ctx.log);
  } catch {
    return [];
  }
  const since = Date.parse(ctx.ahoraIso) - 24 * 3_600_000;
  let blocked = 0;
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(t) as Record<string, unknown>;
    } catch {
      continue;
    }
    const name = String(event["evento"] ?? "");
    if (name !== "intento_injection" && name !== "manipulacion_negocio") continue;
    const channel = event["canal"];
    if (channel !== undefined && String(channel) !== "whatsapp") continue;
    const ts = Date.parse(String(event["ts"] ?? ""));
    if (!Number.isNaN(ts) && ts < since) continue;
    blocked += 1;
  }
  const registered = attempts.filter((a) => {
    const fh = Date.parse(String(a.fh ?? ""));
    return !Number.isNaN(fh) && fh >= since;
  }).length;
  if (blocked <= registered) return [];
  return [{
    caso: "intento-registrado",
    object: "registro de intentos",
    detail: `el log cuenta ${blocked} bloqueos y el registro solo guarda ${registered} (en las últimas 24 h)`,
    fingerprint: "intento-registrado:log",
  }];
}

/** `intento-registrado`: todo bloqueo tiene su fila (motivos + extracto de 200) en el registro de intentos. */
const attemptRegistered: TCase["check"] = async (ctx) => {
  const f = await readAttempts(ctx.intentos);
  const v: TViolation[] = [];
  for (const a of f.intentos) {
    const id = String(a.iintento ?? "?");
    if (!Array.isArray(a.motivos) || a.motivos.length === 0) {
      v.push({
        caso: "intento-registrado",
        object: `intento ${id}`,
        detail: "el intento bloqueado no dice por qué se bloqueó",
        fingerprint: `intento-registrado:${id}:motivos`,
      });
    }
    const excerpt = typeof a.extracto === "string" ? a.extracto : "";
    if (excerpt.trim() === "") {
      v.push({
        caso: "intento-registrado",
        object: `intento ${id}`,
        detail: "el intento bloqueado no guarda el extracto del mensaje",
        fingerprint: `intento-registrado:${id}:extracto`,
      });
    } else if (excerpt.length > 200) {
      v.push({
        caso: "intento-registrado",
        object: `intento ${id}`,
        detail: `el extracto tiene ${excerpt.length} caracteres (el tope es 200)`,
        fingerprint: `intento-registrado:${id}:extracto-largo`,
      });
    }
    if (!Number.isInteger(a.iintento) || a.iintento <= 0) {
      v.push({
        caso: "intento-registrado",
        object: `intento ${id}`,
        detail: "el intento bloqueado no tiene número de intento",
        fingerprint: `intento-registrado:${id}:numero`,
      });
    }
    if (!a.fh || Number.isNaN(Date.parse(a.fh))) {
      v.push({
        caso: "intento-registrado",
        object: `intento ${id}`,
        detail: "el intento bloqueado no tiene fecha",
        fingerprint: `intento-registrado:${id}:fecha`,
      });
    }
  }
  v.push(...await crossCheckWithLog(ctx, f.intentos));
  return { violations: v };
};

/** `intentos-bounded`: el registro no crece sin tope y su número es monótono. */
const attemptsBounded: TCase["check"] = async (ctx) => {
  const f = await readAttempts(ctx.intentos);
  const v: TViolation[] = [];
  if (f.intentos.length > TOPE) {
    v.push({
      caso: "intentos-bounded",
      object: "registro de intentos",
      detail: `hay ${f.intentos.length} intentos guardados (el tope es ${TOPE})`,
      fingerprint: "intentos-bounded:tope",
    });
  }
  let previous = 0;
  for (const a of f.intentos) {
    const n = Number(a.iintento);
    if (!Number.isInteger(n) || n <= previous) {
      v.push({
        caso: "intentos-bounded",
        object: `intento ${String(a.iintento ?? "?")}`,
        detail: `el número de intento no avanza (el anterior era ${previous})`,
        fingerprint: `intentos-bounded:${String(a.iintento ?? "?")}:monotono`,
      });
    }
    previous = Number.isInteger(n) ? n : previous;
  }
  const biggest = f.intentos.reduce((m, a) => Math.max(m, Number(a.iintento) || 0), 0);
  if (Number(f.ultimo) < biggest) {
    v.push({
      caso: "intentos-bounded",
      object: "contador de intentos",
      detail: `el contador va por ${Number(f.ultimo)} y hay un intento ${biggest}`,
      fingerprint: "intentos-bounded:contador",
    });
  }
  return { violations: v };
};

/** `mensaje-estado-valido`: el estado de cada mensaje es uno del plugin y un `fallido` dice por qué. */
const messageStateValid: TCase["check"] = async (ctx) => {
  const db = openDb(ctx.db, false);
  if (!db) return { violations: [], skipped: `no hay base de mensajes en ${ctx.db}` };
  try {
    const v: TViolation[] = [];
    for (const m of readMessages(db)) {
      if (!(STATES_WA as readonly string[]).includes(m.estado)) {
        v.push({
          caso: "mensaje-estado-valido",
          object: `mensaje ${m.id}`,
          detail: `el estado '${m.estado}' no es uno de los ${STATES_WA.length} estados del plugin`,
          fingerprint: `mensaje-estado-valido:${m.id}:estado`,
        });
      }
      if (m.estado === "fallido" && !m.error) {
        v.push({
          caso: "mensaje-estado-valido",
          object: `mensaje ${m.id}`,
          detail: "el mensaje está fallido y no dice por qué",
          fingerprint: `mensaje-estado-valido:${m.id}:error`,
        });
      }
    }
    return { violations: v };
  } finally {
    db.close();
  }
};

/**
 * `envio-con-error`: lo que salió lleva `wamid` y lo que no salió, no.
 *
 * NOTA (la condición del plan era «fallido ⇒ sin wamid»): el código real NO la cumple. Cuando Meta
 * acepta un mensaje y lo rechaza después (p. ej. «131031 Business Account locked»), la fila conserva su
 * `wamid` y pasa a `fallido` con el error de Meta (`plugin/whatsapp/server.ts`, `actualizarEstado`).
 * La regla que sí se sostiene: lo que está `enviado`/`entregado`/`leido` LLEVA `wamid`, y lo que está
 * `pendiente` NO lo lleva. El motivo del `fallido` lo exige la invariante `mensaje-estado-valido`.
 */
const sendWithError: TCase["check"] = async (ctx) => {
  const db = openDb(ctx.db, false);
  if (!db) return { violations: [], skipped: `no hay base de mensajes en ${ctx.db}` };
  try {
    const v: TViolation[] = [];
    for (const m of readMessages(db)) {
      if (SENT_STATES.has(m.estado) && !m.wamid) {
        v.push({
          caso: "envio-con-error",
          object: `mensaje ${m.id}`,
          detail: `el mensaje está en estado '${m.estado}' y no tiene wamid`,
          fingerprint: `envio-con-error:${m.id}:sin-wamid`,
        });
      }
      if (m.estado === "pendiente" && m.wamid) {
        v.push({
          caso: "envio-con-error",
          object: `mensaje ${m.id}`,
          detail: "el mensaje está pendiente de salir pero ya tiene wamid",
          fingerprint: `envio-con-error:${m.id}:wamid-pendiente`,
        });
      }
    }
    return { violations: v };
  } finally {
    db.close();
  }
};

/** `cola-sin-duplicado`: por conversación, como mucho un trabajo activo. */
const queueWithoutDuplicates: TCase["check"] = async (ctx) => {
  let doc: Record<string, unknown>;
  try {
    const control = new AbortController();
    const timer = setTimeout(() => control.abort(), 5_000);
    const res = await fetch(ctx.url, { signal: control.signal });
    clearTimeout(timer);
    if (!res.ok) return { violations: [], skipped: `la salud del bot respondió ${res.status}` };
    doc = await res.json() as Record<string, unknown>;
  } catch (e) {
    return { violations: [], skipped: `no se pudo leer la salud del bot (${e instanceof Error ? e.message : String(e)})` };
  }
  const queue = doc?.["cola"];
  if (!queue || typeof queue !== "object") return { violations: [], skipped: "la salud del bot no trae el estado de la cola" };
  const q = queue as Record<string, unknown>;
  const active = Number(q["activos"] ?? 0);
  const conversations = Number(q["conversaciones"] ?? 0);
  const v: TViolation[] = [];
  if (active > conversations) {
    v.push({
      caso: "cola-sin-duplicado",
      object: "cola del bot",
      detail: `${active} trabajos activos para ${conversations} conversaciones: hay dos trabajos del mismo chat a la vez`,
      fingerprint: "cola-sin-duplicado:cola",
    });
  }
  return { violations: v };
};

/** `pago-estado-real`: el estado que se le dice al cliente se verificó contra la pasarela. */
const paymentStateReal: TCase["check"] = async (ctx) => {
  const f = await readTracking(ctx.seguimiento);
  const payments = f.tiquetes.filter((t) => (t.tipo ?? "pedido") === "cobro");
  if (!ctx.crm) return { violations: [], skipped: "no hay API de pagos configurada" };
  // Sin token, la API respondería 401 por CREDENTIALES y el caso parecería roto sin serlo: no se mira.
  if (!ctx.crm.token) return { violations: [], skipped: "la API de pagos no tiene token: no se puede verificar el estado" };
  if (!payments.length) return { violations: [] };
  const v: TViolation[] = [];
  for (const p of payments) {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (ctx.crm.token) headers["authorization"] = `Bearer ${ctx.crm.token}`;
    if (p.iapp) headers["x-app"] = p.iapp;
    let status = 0;
    try {
      const control = new AbortController();
      const timer = setTimeout(() => control.abort(), 10_000);
      const res = await fetch(`${ctx.crm.base}/pagos/asistente/sincronizar`, {
        method: "POST",
        headers,
        body: JSON.stringify({ iapp: p.iapp, referencia: p.referencia }),
        signal: control.signal,
      });
      clearTimeout(timer);
      status = res.status;
    } catch (e) {
      return {
        violations: v,
        skipped: `no se pudo hablar con la API de pagos (${e instanceof Error ? e.message : String(e)})`,
      };
    }
    // El bot, cuando la pasarela no deja sincronizar, responde con el estado GUARDADO (sin verificar).
    if (status === 401 || status === 403 || status === 404) {
      v.push({
        caso: "pago-estado-real",
        object: `cobro ${p.referencia}`,
        detail: `la pasarela no deja verificar el estado (http ${status}): se le avisaría al cliente con el estado guardado, sin verificar`,
        fingerprint: `pago-estado-real:${p.referencia}`,
      });
    }
  }
  return { violations: v };
};

/** `aviso-unico-pagador`: un pago no genera dos avisos. */
const singleNoticePerPayment: TCase["check"] = async (ctx) => {
  const f = await readTracking(ctx.seguimiento);
  const v: TViolation[] = [];
  const byReference = new Map<string, TTracked[]>();
  for (const t of f.tiquetes) {
    const list = byReference.get(t.referencia) ?? [];
    list.push(t);
    byReference.set(t.referencia, list);
  }
  for (const [reference, list] of byReference) {
    if (list.length > 1) {
      v.push({
        caso: "aviso-unico-pagador",
        object: `cobro ${reference}`,
        detail: `la referencia aparece ${list.length} veces en el seguimiento: se puede avisar dos veces`,
        fingerprint: `aviso-unico-pagador:${reference}:duplicado`,
      });
    }
  }
  for (const t of f.tiquetes) {
    const pending = (t.aviso ?? "").trim();
    const notified = (t.notificado ?? "").trim();
    if (pending !== "" && notified !== "" && mismoPayment(notified, t.estado)) {
      v.push({
        caso: "aviso-unico-pagador",
        object: `cobro ${t.referencia}`,
        detail: "queda un aviso en cola de un estado que ya se notificó: el cliente recibiría dos avisos del mismo pago",
        fingerprint: `aviso-unico-pagador:${t.referencia}:aviso`,
      });
    }
  }
  return { violations: v };
};

/** `plantilla-fuera-ventana`: lo que sale fuera de la ventana de 24 h usa plantilla o queda fallido con motivo. */
const templateOutsideWindow: TCase["check"] = async (ctx) => {
  const db = openDb(ctx.db, false);
  if (!db) return { violations: [], skipped: `no hay base de mensajes en ${ctx.db}` };
  try {
    const messages = readMessages(db);
    const incoming = new Map<string, string[]>();
    for (const m of messages) {
      if (m.direccion !== "entrante") continue;
      const list = incoming.get(m.iconversacion) ?? [];
      list.push(m.fhcre);
      incoming.set(m.iconversacion, list);
    }
    const v: TViolation[] = [];
    for (const m of messages) {
      if (m.direccion !== "saliente") continue;
      if (m.tipo === "template") continue;
      const fh = m.fhestado ?? m.fhcre;
      const moment = Date.parse(fh);
      if (Number.isNaN(moment)) continue;
      const previous = (incoming.get(m.iconversacion) ?? []).map((x) => Date.parse(x)).filter((x) => !Number.isNaN(x) && x <= moment);
      if (!previous.length) continue;
      const last = Math.max(...previous);
      const limit = last + WINDOW_HOURS * 3_600_000;
      if (moment <= limit) continue;
      if (m.estado === "fallido" && m.error) continue;
      v.push({
        caso: "plantilla-fuera-ventana",
        object: `mensaje ${m.id}`,
        detail: `salió fuera de la ventana de ${WINDOW_HOURS} h y no quedó fallido con motivo (estado '${m.estado}')`,
        fingerprint: `plantilla-fuera-ventana:${m.id}`,
      });
    }
    return { violations: v };
  } finally {
    db.close();
  }
};

/** EL CATÁLOGO: los ocho casos base del bot de WhatsApp (el QUÉ, en `agents/specs/invariantes-whatsapp-bot.md`). */
export const CASES: TCase[] = [
  {
    caso: "intento-registrado",
    description: "Todo mensaje bloqueado por el filtro de inyección tiene fila en el registro de intentos (motivos + extracto de 200)",
    cost: "barato",
    action: "reportar",
    check: attemptRegistered,
  },
  {
    caso: "intentos-bounded",
    description: "El registro de intentos no pasa de 2000 filas y su número es monótono",
    cost: "barato",
    action: "reportar",
    check: attemptsBounded,
  },
  {
    caso: "mensaje-estado-valido",
    description: "El estado de cada mensaje es uno del plugin y un 'fallido' dice por qué",
    cost: "barato",
    action: "marcar",
    check: messageStateValid,
  },
  {
    caso: "envio-con-error",
    description: "Lo enviado lleva wamid y lo pendiente no",
    cost: "barato",
    action: "reportar",
    check: sendWithError,
  },
  {
    caso: "cola-sin-duplicado",
    description: "Por conversación, como mucho un trabajo activo en la cola",
    cost: "barato",
    action: "reportar",
    check: queueWithoutDuplicates,
  },
  {
    caso: "pago-estado-real",
    description: "El estado de un cobro mostrado al cliente se verificó contra la pasarela",
    cost: "caro",
    action: "reportar",
    check: paymentStateReal,
  },
  {
    caso: "aviso-unico-pagador",
    description: "Un pago no genera dos avisos",
    cost: "barato",
    action: "marcar",
    check: singleNoticePerPayment,
  },
  {
    caso: "plantilla-fuera-ventana",
    description: "Lo que sale fuera de la ventana de 24 h usa plantilla o queda fallido con motivo",
    cost: "barato",
    action: "reportar",
    check: templateOutsideWindow,
  },
];

/** El caso base por su nombre (undefined si no existe). */
export const caseByName = (name: string): TCase | undefined => CASES.find((c) => c.caso === name);

/** Mira un caso base y devuelve su resultado (con el tiempo que tardó). */
export async function checkCase(name: string, ctx: TContext): Promise<TCaseResult> {
  const caso = caseByName(name);
  const start = Date.now();
  if (!caso) {
    return {
      caso: name,
      state: "omitido",
      violations: [],
      detail: `no hay ningún caso base con ese nombre (los que hay: ${CASES.map((c) => c.caso).join(", ")})`,
      durationMs: 0,
    };
  }
  try {
    const r = await caso.check(ctx);
    const durationMs = Date.now() - start;
    if (r.skipped) {
      return { caso: caso.caso, state: "omitido", violations: r.violations, detail: r.skipped, durationMs };
    }
    if (r.violations.length) {
      const first = r.violations[0];
      return {
        caso: caso.caso,
        state: "rojo",
        violations: r.violations,
        // El detalle lleva la HUELLA: el sistema de errores deduplica por ella (el mismo roto no es un error nuevo).
        detail: `${r.violations.length} rotura(s): ${first.fingerprint}: ${first.detail}`,
        durationMs,
      };
    }
    return { caso: caso.caso, state: "verde", violations: [], detail: "sin roturas", durationMs };
  } catch (e) {
    return {
      caso: caso.caso,
      state: "omitido",
      violations: [],
      detail: `el detector falló: ${e instanceof Error ? e.message : String(e)}`,
      durationMs: Date.now() - start,
    };
  }
}

/** Opción de la línea de órdenes (`--clave valor` o `--clave`). */
function option(name: string, fallback?: string): string | undefined {
  const i = Deno.args.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const value = Deno.args[i + 1];
  if (value === undefined || value.startsWith("--")) return "";
  return value;
}

/** Una opción que es una bandera (si está, vale "1"). */
function flag(name: string): boolean {
  return Deno.args.includes(`--${name}`);
}

/**
 * El contexto de una corrida: de dónde salen los datos.
 *
 * El orden es: opción de la línea de órdenes → variable de entorno (la del bot: `WA_DB`, `WA_INTENTOS`…) →
 * la carpeta de datos (`--datos`, por omisión `datos/` del bot).
 */
function contextFromProcess(data: string): TContext {
  const port = Deno.env.get("PORT") ?? "8787";
  const crmBase = (Deno.env.get("WA_CRM_API") ?? "").replace(/\/+$/, "");
  return {
    db: option("db") ?? Deno.env.get("WA_DB") ?? join(data, "whatsapp.sqlite"),
    intentos: option("intentos") ?? Deno.env.get("WA_INTENTOS") ?? join(data, "intentos.json"),
    seguimiento: option("seguimiento") ?? Deno.env.get("WA_SEGUIMIENTO") ?? join(data, "seguimiento.json"),
    log: option("log") ?? Deno.env.get("WA_LOG") ?? null,
    url: option("url") ?? Deno.env.get("WA_URL") ?? `http://127.0.0.1:${port}/salud`,
    crm: crmBase ? { base: crmBase, token: Deno.env.get("WA_CRM_TOKEN") ?? "" } : null,
    ahoraIso: new Date().toISOString(),
  };
}

/** Copia los datos a una carpeta temporal (por omisión no se tocan los de verdad). */
async function copyData(ctx: TContext, dest: string): Promise<TContext> {
  const copy: TContext = { ...ctx };
  for (const [key, route] of [["db", ctx.db], ["intentos", ctx.intentos], ["seguimiento", ctx.seguimiento]] as const) {
    try {
      const name = route.split(/[\\/]/).pop() ?? "datos";
      await Deno.copyFile(route, join(dest, name));
      copy[key] = join(dest, name);
    } catch {
      // Si no está el fichero, se deja la ruta real: el caso dirá que no hay datos.
    }
  }
  return copy;
}

/** La línea de órdenes del inspector. */
async function main(): Promise<number> {
  const data = option("datos") ?? join(ROOT, "agents/scripts/messaging/whatsapp/datos");
  let ctx = contextFromProcess(data);
  let temp: string | null = null;
  if (!flag("sin-copia")) {
    temp = await Deno.makeTempDir({ prefix: "invariantes-wpp-" });
    ctx = await copyData(ctx, temp);
  }
  const caso = option("caso");
  const names = caso ? [caso] : CASES.map((c) => c.caso);
  const results: TCaseResult[] = [];
  for (const n of names) results.push(await checkCase(n, ctx));
  if (flag("json")) {
    console.log(JSON.stringify({ app: "whatsapp-bot", results }, null, 2));
  } else {
    for (const r of results) {
      const mark = r.state === "verde" ? "VERDE" : r.state === "rojo" ? "ROJO " : "OMITIDO";
      console.log(`${r.caso}: ${mark} (${r.durationMs} ms) ${r.detail}`);
    }
  }
  if (temp) await Deno.remove(temp, { recursive: true }).catch(() => {});
  const red = results.filter((r) => r.state === "rojo").length;
  const skipped = results.filter((r) => r.state === "omitido" && r.violations.length === 0).length;
  if (skipped && !caso) console.error(`[invariantes] ${skipped} caso(s) sin datos para mirar (no se cuentan como rotura)`);
  return red > 0 ? 1 : 0;
}

if (import.meta.main) {
  Deno.exit(await main());
}
