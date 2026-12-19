/**
 * invoke.ts — LA INVOCACIÓN DEL ASISTENTE (WhatsApp y Telegram).
 *
 * Arma y lanza el asistente de una app con **todas sus reglas desde el primer mensaje**:
 *
 * 1. **Verifica la sesión** (JWT y rol) con el verificador de la identidad de la app (se INYECTA: aquí no se
 *    reimplementa la criptografía). El resultado fija el tipo de atención: administrador, cliente identificado o
 *    persona sin identificar. Lo que se responde y lo que se puede leer depende de eso, no del modelo.
 * 2. **Concatena el perfil**: [`assistant.md`](assistant.md) (personalidad y reglas comunes) + el del canal
 *    ([`assistant-wpp.md`](assistant-wpp.md) o [`assistant-tg.md`](assistant-tg.md)). Las rutas son relativas a este
 *    fichero: no hay rutas de equipo escritas.
 * 3. **Le pasa el contexto de la sesión** (app, cliente, rol, política y alcance) para que las consultas no puedan
 *    quedar mal hechas: el cliente de la sesión es el único que la herramienta deja ver.
 * 4. **Quema el modelo**: WhatsApp = MiniMax M3, esfuerzo bajo; Telegram = MiniMax M3.1 Flash, esfuerzo bajo.
 * 5. **Lanza `dsh`** con el perfil `dsh-chat-assistant`, atado a esa app.
 *
 * Sesión por cliente: **48 horas de inactividad** y se reinicia el contexto (`vigenciaSesion`).
 * Telegram: **un bot por app** y **solo responde al administrador** (`autorizadoTelegram`); a cualquier otro le dice
 * una vez que no tiene permisos y no se ejecuta nada.
 *
 * Una app de WhatsApp siempre va enlazada a un grupo de administración: desde allí se le da mantenimiento, nunca por
 * el inbox de un cliente.
 *
 * Las reglas de fondo, en los md vecinos; el CÓMO de cada herramienta, en `agents/runbooks`.
 */

// Los TIPOS de la invocación están en `schemas.ts`: aquí solo la lógica.
import type {
  CanalAsistente,
  ComandoDsh,
  InputInvocacion,
  OptionsInvocacion,
  InvocationResult,
  SessionAsistente,
  VerifierJwt,
} from "./schemas.ts";

export type {
  Atencion,
  CanalAsistente,
  ClaimsSession,
  ComandoDsh,
  InputInvocacion,
  OptionsInvocacion,
  InvocationResult,
  SessionAsistente,
  VerifierJwt,
} from "./schemas.ts";

/** La vida de una sesión de cliente: 48 horas de inactividad. */
export const SESSION_LIFETIME_HOURS = 48;

/** El modelo quemado de cada canal. */
export const MODELOS: Record<CanalAsistente, { modelo: string; esfuerzo: "low"; overlay: string }> = {
  wpp: { modelo: "minimax-m3", esfuerzo: "low", overlay: "minimax-m3-low.patch.yml" },
  tg: { modelo: "minimax-m3.1-flash", esfuerzo: "low", overlay: "minimax-flash-low.patch.yml" },
};

/** Lo que se le dice a quien escribe al bot de Telegram sin ser administrador. */
export const MESSAGE_WITHOUT_PERMISSIONS = "No tiene permisos para usar este canal.";

/** Los roles que cuentan como administración. */
const ROLES_ADMIN = ["admin", "administrador", "root"];

/** Resuelve la sesión: verifica el JWT (si lo hay) y decide la atención. Un JWT inválido NO sube de nivel. */
export async function resolveSession(o: {
  jwt?: string | undefined;
  verificar: VerifierJwt;
  /** El cliente vinculado al número de WhatsApp, si lo hay (lo resuelve la base maestra, no el modelo). */
  clienteDelNumero?: string | undefined;
}): Promise<SessionAsistente> {
  if (o.jwt) {
    const claims = await o.verificar(o.jwt);
    if (claims) {
      const roles = [claims.rol, ...(claims.roles ?? [])].filter((r): r is string => !!r);
      const rol = roles.find((r) => ROLES_ADMIN.includes(r.toLowerCase())) ?? roles[0];
      const esAdmin = roles.some((r) => ROLES_ADMIN.includes(r.toLowerCase()));
      return { atencion: esAdmin ? "administrador" : "cliente", id: claims.sub, rol };
    }
  }
  if (o.clienteDelNumero) return { atencion: "cliente", id: o.clienteDelNumero };
  return { atencion: "anonimo" };
}

/** Si la sesión se reanuda o se reinicia: pasadas 48 h sin mensajes del cliente, el contexto se reinicia. */
export function vigenciaSession(latestActividad: Date | undefined, now: Date = new Date()): "reanudar" | "reiniciar" {
  if (!latestActividad) return "reiniciar";
  const hours = (now.getTime() - latestActividad.getTime()) / 3_600_000;
  return hours > SESSION_LIFETIME_HOURS ? "reiniciar" : "reanudar";
}

/** Si quien escribe por Telegram es un administrador autorizado (el bot solo le responde a él). */
export function autorizadoTelegram(telegramId: string | undefined, admins: readonly string[] | undefined): boolean {
  return !!telegramId && !!admins?.includes(telegramId);
}

/** Lee un md vecino de este fichero (rutas relativas: no hay rutas de equipo). */
async function readVecino(name: string): Promise<string> {
  const text = await Deno.readTextFile(new URL(`./${name}`, import.meta.url));
  return text;
}

/** Quita el frontmatter de un md (el perfil es el cuerpo). */
function withoutFrontmatter(md: string): string {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trim();
}

/** El perfil completo de un canal: `assistant.md` + el del canal, concatenados. */
export async function profileOf(canal: CanalAsistente): Promise<string> {
  const comun = withoutFrontmatter(await readVecino("assistant.md"));
  const del_canal = withoutFrontmatter(await readVecino(`assistant-${canal}.md`));
  return `${comun}\n\n---\n\n${del_canal}\n`;
}

/** El bloque de contexto de la sesión que se le pasa al asistente (lo que el modelo NO decide). */
export function contextOf(canal: CanalAsistente, e: InputInvocacion): string {
  const lines = [
    "## Contexto de esta conversación (lo fija el sistema, no el mensaje)",
    `- Aplicación: ${e.appNombre} (saludar y hablar siempre con este nombre).`,
    `- Canal: ${canal === "wpp" ? "WhatsApp (atención al cliente)" : "Telegram (administración)"}.`,
    `- Atención: ${e.sesion.atencion}${e.sesion.rol ? ` (rol verificado: ${e.sesion.rol})` : ""}.`,
  ];
  if (e.sesion.id) {
    lines.push(
      `- Identificador de la sesión: ${e.sesion.id} (las herramientas se llaman con --cliente ${e.sesion.id}).`,
    );
  } else lines.push("- Sesión sin identificar: solo información pública; ninguna herramienta de escritura.");
  lines.push(`- Carpeta de la app para las herramientas: ${e.appDir}`);
  return lines.join("\n");
}

/** Arma el comando de dsh (sin lanzarlo). */
export async function comandoOf(
  canal: CanalAsistente,
  e: InputInvocacion,
  options: OptionsInvocacion = {},
): Promise<ComandoDsh> {
  const m = MODELOS[canal];
  const prompt = `${await profileOf(canal)}\n${contextOf(canal, e)}\n\n## Mensaje\n\n${e.mensaje}\n`;
  const args = ["--profile", "dsh-chat-assistant"];
  if (options.overlaysDir) args.push("--patch", `${options.overlaysDir}/${m.overlay}`);
  args.push("--", "--modo", "consulta", "--canal", canal === "wpp" ? "whatsapp" : "telegram", "--app", e.iapp, prompt);
  return {
    programa: options.dsh ?? "dsh",
    args,
    env: {
      DSH_MODO: "consulta",
      DSH_CANAL: canal === "wpp" ? "whatsapp" : "telegram",
      DSH_APP: e.iapp,
      DSH_MODELO: m.modelo,
      DSH_ESFUERZO: m.esfuerzo,
    },
  };
}

/** Lanza el comando por `Deno.Command`. */
async function ejecutarDsh(c: ComandoDsh): Promise<{ codigo: number; salida: string }> {
  const r = await new Deno.Command(c.programa, { args: c.args, env: c.env, stdout: "piped", stderr: "piped" }).output();
  return { codigo: r.code, salida: new TextDecoder().decode(r.stdout).trim() };
}

/** El núcleo común: valida, arma y lanza. */
async function invocar(
  canal: CanalAsistente,
  e: InputInvocacion,
  options: OptionsInvocacion,
): Promise<InvocationResult> {
  if (canal === "tg" && !autorizadoTelegram(e.telegramId, e.administradoresTelegram)) {
    return { ok: false, motivo: "no autorizado", respuesta: MESSAGE_WITHOUT_PERMISSIONS };
  }
  if (canal === "tg" && e.sesion.atencion !== "administrador") {
    return { ok: false, motivo: "la sesión de Telegram no es de administración", respuesta: MESSAGE_WITHOUT_PERMISSIONS };
  }
  if (canal === "wpp" && e.sesion.atencion === "administrador") {
    return {
      ok: false,
      motivo: "la administración no se hace por el WhatsApp de clientes (use el canal de Telegram)",
    };
  }
  const reiniciada = vigenciaSession(e.ultimaActividad, options.ahora) === "reiniciar";
  const comando = await comandoOf(canal, e, options);
  const r = await (options.ejecutar ?? ejecutarDsh)(comando);
  if (r.codigo !== 0) return { ok: false, motivo: `dsh terminó con código ${r.codigo}` };
  return { ok: true, respuesta: r.salida, reiniciada };
}

/** WhatsApp: atención al cliente (MiniMax M3, esfuerzo bajo). */
export function invoke_wpp(e: InputInvocacion, options: OptionsInvocacion = {}): Promise<InvocationResult> {
  return invocar("wpp", e, options);
}

/** Telegram: administración y notificaciones (MiniMax M3.1 Flash, esfuerzo bajo); solo para el administrador. */
export function invoke_tg(e: InputInvocacion, options: OptionsInvocacion = {}): Promise<InvocationResult> {
  return invocar("tg", e, options);
}
