/**
 * LA CONFIGURACIÓN DEL BOT DE TELEGRAM (lo general, sin secretos dentro).
 *
 * QUÉ ES: todo lo que el bot necesita saber de su entorno, leído del ENTORNO (nunca de un fichero
 * versionado). El token de Telegram NO está aquí: llega por `TELEGRAM_TOKEN` (o por el fichero de
 * entorno que le indique `TELEGRAM_ENV_FILE`), y de él solo se conserva la longitud para el resumen.
 *
 * POR QUÉ UNA SOLA FUNCIÓN: el bot se configura igual en el PC y en el VPS (solo cambian las variables
 * de entorno). No hay ninguna ruta del VPS escrita en el código.
 *
 * REGLA DURA: con el flag del registro general APAGADO (lo de por defecto), el bot se comporta EXACTAMENTE
 * como si este adaptador no existiera.
 */

/** El nodo donde corre el bot. */
export type Nodo = "pc" | "vps";

/** Cómo contesta el bot: `completo` (grupos y privados) o `privado` (solo el chat del autor). */
export type Mode = "completo" | "privado";

/** La configuración completa del bot. */
export type Config = {
  /** El token de Telegram (SECRETO: nunca se escribe en un repo ni en un md). */
  token: string;
  /** La base de la API de Telegram (para los que usan un espejo). */
  apiBase: string;
  /** Qué nodo es este (`pc` o `vps`): decide el nombre de la base del chat y la identidad. */
  nodo: Nodo;
  /** El modo del bot. */
  modo: Mode;
  /** El chat privado del autor (el que tiene todos los privilegios). */
  chatId: number;
  /** Los grupos extra donde contesta este bot (los del canal entre bots, si los hay). */
  canales: number[];
  /** La carpeta de estado (tablas, permisos, logs). */
  estadoDir: string;
  /** La carpeta de la tabla de atajos (si está vacía, se usa la de por defecto del repo). */
  atajosDir: string;
  /** El perfil de DSH que contesta (el que trae las reglas del bot). */
  perfil: string;
  /** El ejecutable de DSH. */
  dshBin: string;
  /** La carpeta de trabajo de DSH. */
  dshCwd: string;
  /**
   * LA PILA DE MODELOS (solo cuando el ejecutable es `dsh-modelo`): MiniMax PRIMERO y, si no hay cupo, el
   * respaldo gratis (Nemotron por OpenRouter). Nunca DeepSeek. Va al hijo como `DSH_PILA`.
   */
  pila: string;
  /** Los milisegundos que se espera al modelo antes de rendirse. */
  dshTimeoutMs: number;
  /** Cuántos turnos del modelo pueden correr a la vez. */
  concurrencia: number;
  /** El tamaño máximo (en bytes) de un vídeo que se manda por Telegram (la API corta a los 50 MB). */
  maxVideoBytes: number;
  /**
   * LOS FICHEROS DE LAS LLAVES DEL STT (el módulo compartido `ia-gratis` los lee: `.env` o JSON).
   *
   * POR QUÉ: las llaves no se copian al repo ni al servicio: se leen del fichero de claves que ya genera
   * el sistema (`TELEGRAM_STT_ARCHIVOS` o, si no, `IA_GRATIS_ARCHIVOS`, que es el nombre del módulo).
   */
  sttArchivos: string[];
  /** EL REGISTRO GENERAL (el del meta repo `muestralo-full`): dónde está su base. */
  registroDb: string;
  /** EL FLAG del registro general: APAGADO por defecto (con él apagado, no se abre la base). */
  registroActivo: boolean;
  /** El fichero de entorno que se puede cargar al arrancar (nunca versionado). */
  envFile: string;
};

/** Convierte un texto en una lista de números (chat ids). */
export function listNumbers(text: string): number[] {
  return text
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => Number(t))
    .filter((n) => Number.isFinite(n) && n !== 0);
}

/** El nodo de este bot (por el entorno; si no dice nada, la plataforma). */
export function nodoCurrent(env_: NodeJS.ProcessEnv = process.env): Nodo {
  const dicho = String(env_.TELEGRAM_NODO ?? env_.TELEGRAM_MAQUINA ?? "").toLowerCase();
  if (dicho === "pc" || dicho === "vps") return dicho;
  return process.platform === "win32" ? "pc" : "vps";
}

/**
 * Carga la configuración desde el entorno.
 *
 * `base` es la carpeta donde vive el repo (se usa para las rutas por defecto que dependen de ella).
 */
export function loadConfig(
  base: string = process.cwd(),
  env_: Record<string, string | undefined> = process.env,
): Config {
  const previo = env_;
  const read = (name: string, porDefecto = "") => {
    const v = previo[name];
    return v === undefined || v === "" ? porDefecto : String(v);
  };
  const stateDir = read("TELEGRAM_ESTADO_DIR", `${base}/datos/estado`);
  const mode = read("TELEGRAM_MODO", "completo").toLowerCase() === "privado" ? "privado" : "completo";
  return {
    token: read("TELEGRAM_TOKEN", ""),
    apiBase: read("TELEGRAM_API_BASE", "https://api.telegram.org").replace(/\/+$/, ""),
    nodo: nodoCurrent(previo),
    modo: mode,
    chatId: Number(read("TELEGRAM_CHAT_ID", "0")) || 0,
    canales: listNumbers(read("TELEGRAM_CANALES", "")),
    estadoDir: stateDir,
    atajosDir: read("TELEGRAM_ATAJOS_DIR", `${base}/datos`),
    perfil: read("TELEGRAM_PERFIL", "dsh-chat-assistant"),
    dshBin: read("TELEGRAM_DSH_BIN", "dsh"),
    dshCwd: read("TELEGRAM_DSH_CWD", stateDir),
    pila: read("TELEGRAM_PILA", "minimax,nemo,nemo2"),
    dshTimeoutMs: Number(read("TELEGRAM_DSH_TIMEOUT_MS", "180000")) || 180000,
    concurrencia: Math.max(1, Number(read("TELEGRAM_CONCURRENCIA", "2")) || 2),
    maxVideoBytes: Number(read("TELEGRAM_MAX_VIDEO_BYTES", String(49 * 1024 * 1024))) || 49 * 1024 * 1024,
    sttArchivos: (read("TELEGRAM_STT_ARCHIVOS", "") || read("IA_GRATIS_ARCHIVOS", ""))
      .split(/[;,\n]/)
      .map((x) => x.trim())
      .filter(Boolean),
    registroDb: read("TG_REGISTRO_DB", ""),
    // EL FLAG NACE APAGADO: con él apagado el bot no abre la base del registro general.
    registroActivo: read("TG_REGISTRO_ACTIVO", "0") !== "0",
    envFile: read("TELEGRAM_ENV_FILE", ""),
  };
}

/** Un resumen SIN secretos (para el log y para que cualquier agente sepa qué hay). */
export function summaryConfig(cfg: Config): Record<string, unknown> {
  return {
    nodo: cfg.nodo,
    modo: cfg.modo,
    apiBase: cfg.apiBase,
    token: cfg.token ? `configurado (${cfg.token.length} caracteres)` : "PENDIENTE",
    chatId: cfg.chatId || null,
    canales: cfg.canales,
    estadoDir: cfg.estadoDir,
    perfil: cfg.perfil,
    registroActivo: cfg.registroActivo,
    registroDb: cfg.registroDb || null,
  };
}
