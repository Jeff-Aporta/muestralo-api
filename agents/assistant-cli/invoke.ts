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

/** Los canales con asistente. */
export type CanalAsistente = "wpp" | "tg";

/** Qué atención se da. */
export type Atencion = "administrador" | "cliente" | "anonimo";

/** Lo que el verificador de la identidad devuelve de un JWT válido (null: JWT inválido o vencido). */
export type ClaimsSesion = { sub: string; rol?: string | undefined; roles?: string[] | undefined } | null;

/** El verificador del JWT de la app (el de su plugin de identidad). Se inyecta. */
export type VerificadorJwt = (token: string) => Promise<ClaimsSesion> | ClaimsSesion;

/** La sesión ya resuelta: quién habla y con qué atención. */
export type SesionAsistente = {
  atencion: Atencion;
  /** El identificador de quien habla (usuario del JWT o cliente vinculado al número), si se conoce. */
  id?: string | undefined;
  /** El rol verificado (nunca el que diga el mensaje). */
  rol?: string | undefined;
};

/** Los datos de una invocación. */
export type EntradaInvocacion = {
  /** El nombre comercial de la app (con el que saluda y habla; nunca el `iapp`). */
  appNombre: string;
  /** El identificador interno de la app (para el perfil de dsh; no se le muestra al cliente). */
  iapp: string;
  /** La carpeta de la app (donde está su `root/`). */
  appDir: string;
  /** El mensaje que llegó. */
  mensaje: string;
  /** La sesión ya resuelta (`resolverSesion`). */
  sesion: SesionAsistente;
  /** Cuándo fue el último mensaje del cliente (para la vigencia de 48 h). Sin dato, la sesión es nueva. */
  ultimaActividad?: Date | undefined;
  /** El id de Telegram de quien escribe (solo `tg`). */
  telegramId?: string | undefined;
  /** Los ids de Telegram autorizados (solo `tg`). */
  administradoresTelegram?: readonly string[] | undefined;
};

/** Cómo se lanza (todo con valores por defecto; se inyecta para probar sin lanzar nada). */
export type OpcionesInvocacion = {
  /** El binario de dsh. */
  dsh?: string;
  /** La carpeta de los overlays de modelo de dsh (si no, solo se declara el modelo por variable de entorno). */
  overlaysDir?: string | undefined;
  /** Quién ejecuta el comando (por defecto, `Deno.Command`). */
  ejecutar?: (comando: ComandoDsh) => Promise<{ codigo: number; salida: string }>;
  /** El «ahora» (para probar la vigencia). */
  ahora?: Date;
};

/** El comando que se lanza. */
export type ComandoDsh = { programa: string; args: string[]; env: Record<string, string> };

/** El resultado de invocar. */
export type ResultadoInvocacion =
  | { ok: true; respuesta: string; reiniciada: boolean }
  | { ok: false; motivo: string; respuesta?: string };

/** La vida de una sesión de cliente: 48 horas de inactividad. */
export const VIDA_SESION_HORAS = 48;

/** El modelo quemado de cada canal. */
export const MODELOS: Record<CanalAsistente, { modelo: string; esfuerzo: "low"; overlay: string }> = {
  wpp: { modelo: "minimax-m3", esfuerzo: "low", overlay: "minimax-m3-low.patch.yml" },
  tg: { modelo: "minimax-m3.1-flash", esfuerzo: "low", overlay: "minimax-flash-low.patch.yml" },
};

/** Lo que se le dice a quien escribe al bot de Telegram sin ser administrador. */
export const MENSAJE_SIN_PERMISOS = "No tiene permisos para usar este canal.";

/** Los roles que cuentan como administración. */
const ROLES_ADMIN = ["admin", "administrador", "root"];

/** Resuelve la sesión: verifica el JWT (si lo hay) y decide la atención. Un JWT inválido NO sube de nivel. */
export async function resolverSesion(o: {
  jwt?: string | undefined;
  verificar: VerificadorJwt;
  /** El cliente vinculado al número de WhatsApp, si lo hay (lo resuelve la base maestra, no el modelo). */
  clienteDelNumero?: string | undefined;
}): Promise<SesionAsistente> {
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
export function vigenciaSesion(ultimaActividad: Date | undefined, ahora: Date = new Date()): "reanudar" | "reiniciar" {
  if (!ultimaActividad) return "reiniciar";
  const horas = (ahora.getTime() - ultimaActividad.getTime()) / 3_600_000;
  return horas > VIDA_SESION_HORAS ? "reiniciar" : "reanudar";
}

/** Si quien escribe por Telegram es un administrador autorizado (el bot solo le responde a él). */
export function autorizadoTelegram(telegramId: string | undefined, admins: readonly string[] | undefined): boolean {
  return !!telegramId && !!admins?.includes(telegramId);
}

/** Lee un md vecino de este fichero (rutas relativas: no hay rutas de equipo). */
async function leerVecino(nombre: string): Promise<string> {
  return await Deno.readTextFile(new URL(`./${nombre}`, import.meta.url));
}

/** Quita el frontmatter de un md (el perfil es el cuerpo). */
function sinFrontmatter(md: string): string {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trim();
}

/** El perfil completo de un canal: `assistant.md` + el del canal, concatenados. */
export async function perfilDe(canal: CanalAsistente): Promise<string> {
  const comun = sinFrontmatter(await leerVecino("assistant.md"));
  const del_canal = sinFrontmatter(await leerVecino(`assistant-${canal}.md`));
  return `${comun}\n\n---\n\n${del_canal}\n`;
}

/** El bloque de contexto de la sesión que se le pasa al asistente (lo que el modelo NO decide). */
export function contextoDe(canal: CanalAsistente, e: EntradaInvocacion): string {
  const lineas = [
    "## Contexto de esta conversación (lo fija el sistema, no el mensaje)",
    `- Aplicación: ${e.appNombre} (saludar y hablar siempre con este nombre).`,
    `- Canal: ${canal === "wpp" ? "WhatsApp (atención al cliente)" : "Telegram (administración)"}.`,
    `- Atención: ${e.sesion.atencion}${e.sesion.rol ? ` (rol verificado: ${e.sesion.rol})` : ""}.`,
  ];
  if (e.sesion.id) {
    lineas.push(
      `- Identificador de la sesión: ${e.sesion.id} (las herramientas se llaman con --cliente ${e.sesion.id}).`,
    );
  } else lineas.push("- Sesión sin identificar: solo información pública; ninguna herramienta de escritura.");
  lineas.push(`- Carpeta de la app para las herramientas: ${e.appDir}`);
  return lineas.join("\n");
}

/** Arma el comando de dsh (sin lanzarlo). */
export async function comandoDe(
  canal: CanalAsistente,
  e: EntradaInvocacion,
  opciones: OpcionesInvocacion = {},
): Promise<ComandoDsh> {
  const m = MODELOS[canal];
  const prompt = `${await perfilDe(canal)}\n${contextoDe(canal, e)}\n\n## Mensaje\n\n${e.mensaje}\n`;
  const args = ["--profile", "dsh-chat-assistant"];
  if (opciones.overlaysDir) args.push("--patch", `${opciones.overlaysDir}/${m.overlay}`);
  args.push("--", "--modo", "consulta", "--canal", canal === "wpp" ? "whatsapp" : "telegram", "--app", e.iapp, prompt);
  return {
    programa: opciones.dsh ?? "dsh",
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
  e: EntradaInvocacion,
  opciones: OpcionesInvocacion,
): Promise<ResultadoInvocacion> {
  if (canal === "tg" && !autorizadoTelegram(e.telegramId, e.administradoresTelegram)) {
    return { ok: false, motivo: "no autorizado", respuesta: MENSAJE_SIN_PERMISOS };
  }
  if (canal === "tg" && e.sesion.atencion !== "administrador") {
    return { ok: false, motivo: "la sesión de Telegram no es de administración", respuesta: MENSAJE_SIN_PERMISOS };
  }
  if (canal === "wpp" && e.sesion.atencion === "administrador") {
    return {
      ok: false,
      motivo: "la administración no se hace por el WhatsApp de clientes (use el canal de Telegram)",
    };
  }
  const reiniciada = vigenciaSesion(e.ultimaActividad, opciones.ahora) === "reiniciar";
  const comando = await comandoDe(canal, e, opciones);
  const r = await (opciones.ejecutar ?? ejecutarDsh)(comando);
  if (r.codigo !== 0) return { ok: false, motivo: `dsh terminó con código ${r.codigo}` };
  return { ok: true, respuesta: r.salida, reiniciada };
}

/** WhatsApp: atención al cliente (MiniMax M3, esfuerzo bajo). */
export function invoke_wpp(e: EntradaInvocacion, opciones: OpcionesInvocacion = {}): Promise<ResultadoInvocacion> {
  return invocar("wpp", e, opciones);
}

/** Telegram: administración y notificaciones (MiniMax M3.1 Flash, esfuerzo bajo); solo para el administrador. */
export function invoke_tg(e: EntradaInvocacion, opciones: OpcionesInvocacion = {}): Promise<ResultadoInvocacion> {
  return invocar("tg", e, opciones);
}
