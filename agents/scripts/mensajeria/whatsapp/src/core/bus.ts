/**
 * bus.ts - EL CLIENTE DEL BUS DE MENSAJERÍA (el único camino de salida del sistema central).
 *
 * QUÉ ES: el sistema central (spec `sistema-central.md` §6) tiene UN bus de mensajería, en el perfil
 * `dsh-chat-assistant`. Los emisores externos (este repo, el CRM, el gestor de agentes…) NO llaman al
 * servicio de WhatsApp: llaman al bus, y el bus llama al servicio. Un solo camino de salida.
 *
 * POR QUÉ LA CLI Y NO EL MÓDULO: el contrato público del bus es su CLI
 * (`<perfil>/bin/mensaje.mjs <sub> [opciones]`, o el mismo `import { enviar } from '<perfil>/mensaje/bus.mjs'`).
 * Aquí se usa la CLI porque aísla al repo del interior del bus (su contrato es el mismo: mismos parámetros,
 * misma salida JSON, mismos códigos de salida) y porque se puede auditar con un log del sistema.
 *
 * EL CONTRATO (el del bus, no uno inventado):
 *   · `mensaje enviar --canal tg|wpp --appid <id> --a <destino> --texto <texto> [--tipo …] [--archivo …]
 *     [--hilo …] [--ref …] [--extra '<json>'] [--sin-contexto] [--simular]`
 *   · `mensaje entrar --canal --appid --a --texto [--de <remitente>]` (registra un entrante; NO envía)
 *   · La salida es JSON (una línea). Los códigos: 0 ok, 2 argumentos, 3 app desconocida, 4 identidad o
 *     permiso, 5 canal no disponible, 6 el proveedor rechazó, 7 sin cupo.
 *
 * `--simular` NO sale a la red: solo registra el mensaje en la base de la app. Las pruebas lo usan SIEMPRE.
 *
 * DÓNDE ESTÁ EL BUS: `WA_BUS_BIN` (por defecto `<perfil>/bin/mensaje.mjs`, con el perfil en
 * `SISTEMA_PERFIL_DIR` o `~/.dsh/profiles/dsh-chat-assistant`). El intérprete es `node` (`WA_BUS_NODE`).
 */
import { homedir } from "node:os";
import { join } from "@std/path";

/** Los canales que el bus conoce. */
export type CanalBus = "tg" | "wpp";

/** Las opciones de `mensaje enviar` (spec §6.3). */
export type OpcionesEnviarBus = {
  /** El canal por el que sale. */
  canal: CanalBus;
  /** La app cuyo contexto se usa (y cuya base registra el mensaje). */
  appid: string;
  /** El destinatario: `chat_id` de Telegram o teléfono E.164 de WhatsApp. */
  a: string;
  /** El cuerpo del mensaje. */
  texto?: string;
  /** El tipo de contenido (`texto` por defecto). */
  tipo?: "texto" | "imagen" | "documento" | "audio" | "voz" | "video" | "sticker";
  /** La ruta local del fichero (si el tipo es multimedia). */
  archivo?: string;
  /** Fuerza el hilo del canal. */
  hilo?: string;
  /** Clave de idempotencia: con ella, un segundo envío con la misma clave no manda nada. */
  ref?: string;
  /** Campos sueltos del canal (los que el transporte entiende). */
  extra?: Record<string, unknown>;
  /** No carga la personalidad ni las reglas (avisos de máquina). */
  sinContexto?: boolean;
  /** NO sale nada a la red: solo se registra (para pruebas). */
  simular?: boolean;
};

/** Las opciones de `mensaje entrar` (registra un entrante; no envía). */
export type OpcionesEntrarBus = {
  canal: CanalBus;
  appid: string;
  a: string;
  texto: string;
  tipo?: string;
  hilo?: string;
  /** Quién envía (el remitente). */
  de?: string;
};

/** Lo que devuelve el bus: su JSON, su código de salida y su error. */
export type RespuestaBus = {
  /** Si el bus dijo que sí (`ok: true` en su JSON). */
  ok: boolean;
  /** El código de salida del bus (spec §6.4). */
  codigo: number;
  /** El JSON que devolvió (o `null` si no se pudo leer). */
  salida: Record<string, unknown> | null;
  /** El error (el mensaje del bus, si lo hubo). */
  error: string | null;
};

/** El perfil instalado del bus (donde vive `bin/mensaje.mjs` y `mensaje/`). */
export function dirPerfilBus(): string {
  const propio = Deno.env.get("SISTEMA_PERFIL_DIR")?.trim();
  if (propio) return propio;
  return join(homedir(), ".dsh", "profiles", "dsh-chat-assistant");
}

/** La CLI del bus. */
export function rutaBus(): string {
  const propia = Deno.env.get("WA_BUS_BIN")?.trim();
  if (propia) return propia;
  return join(dirPerfilBus(), "bin", "mensaje.mjs");
}

/** El intérprete: el bus es un script de node. */
export function binarioNode(): string {
  return Deno.env.get("WA_BUS_NODE")?.trim() || "node";
}

/** El resultado crudo de correr el bus (lo que devuelve el `CorredorBus`). */
export type SalidaBus = { codigo: number; stdout: string; stderr: string };

/**
 * El CORREDOR del bus (lo que ejecuta la CLI). Se puede cambiar en las pruebas (para no llamar a node).
 *
 * Por defecto: `node <perfil>/bin/mensaje.mjs <sub> …`.
 */
export type CorredorBus = (args: string[], env?: Record<string, string>) => Promise<SalidaBus>;

/** El corredor de verdad: el proceso de node con la CLI del bus. */
export const corredorNode: CorredorBus = async (args, env) => {
  const cmd = new Deno.Command(binarioNode(), {
    args: [rutaBus(), ...args],
    stdout: "piped",
    stderr: "piped",
    ...(env ? { env } : {}),
  });
  const salida = await cmd.output();
  return {
    codigo: salida.code,
    stdout: new TextDecoder().decode(salida.stdout),
    stderr: new TextDecoder().decode(salida.stderr),
  };
};

/** El JSON de la última línea que el bus imprimió (si hay). */
function jsonDe(stdout: string): Record<string, unknown> | null {
  const lineas = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lineas.length - 1; i >= 0; i--) {
    try {
      const v = JSON.parse(lineas[i]!);
      if (v && typeof v === "object") return v as Record<string, unknown>;
    } catch {
      /* no es JSON: se sigue hacia atrás */
    }
  }
  return null;
}

/** Ejecuta el bus y devuelve su JSON y su código. */
export async function ejecutarBus(
  args: string[],
  corredor: CorredorBus = corredorNode,
  env?: Record<string, string>,
): Promise<RespuestaBus> {
  let salida: SalidaBus;
  try {
    salida = await corredor(args, env);
  } catch (e) {
    const mensaje = e instanceof Error ? e.message : String(e);
    return { ok: false, codigo: 5, salida: null, error: `no se pudo ejecutar el bus (${rutaBus()}): ${mensaje}` };
  }
  const json = jsonDe(salida.stdout);
  const ok = salida.codigo === 0 && json?.["ok"] !== false;
  const error = ok ? null : String(json?.["error"] ?? salida.stderr.trim() ?? `el bus terminó con el código ${salida.codigo}`);
  return { ok, codigo: salida.codigo, salida: json, error: ok ? null : error };
}

/** Los argumentos de `mensaje enviar` (en la forma `--clave=valor`, que la CLI parsea sin ambigüedad). */
export function argsDeEnviar(o: OpcionesEnviarBus): string[] {
  const args = [
    "enviar",
    `--canal=${o.canal}`,
    `--appid=${o.appid}`,
    `--a=${o.a}`,
    `--texto=${o.texto ?? ""}`,
  ];
  if (o.tipo && o.tipo !== "texto") args.push(`--tipo=${o.tipo}`);
  if (o.archivo) args.push(`--archivo=${o.archivo}`);
  if (o.hilo) args.push(`--hilo=${o.hilo}`);
  if (o.ref) args.push(`--ref=${o.ref}`);
  if (o.extra && Object.keys(o.extra).length) args.push(`--extra=${JSON.stringify(o.extra)}`);
  if (o.sinContexto) args.push("--sin-contexto");
  if (o.simular) args.push("--simular");
  return args;
}

/**
 * ENVÍA por el bus. Es el ÚNICO camino de salida de los emisores de este repo.
 *
 * El bus se encarga del hilo, del registro en la base de la app, de la idempotencia y de llamar al
 * transporte (Telegram, o el servicio de WhatsApp con `POST /enviar`).
 */
export async function enviarPorBus(
  o: OpcionesEnviarBus,
  corredor: CorredorBus = corredorNode,
  env?: Record<string, string>,
): Promise<RespuestaBus> {
  return await ejecutarBus(argsDeEnviar(o), corredor, env);
}

/** REGISTRA un mensaje entrante en la base de la app (no envía nada). */
export async function registrarEntrantePorBus(
  o: OpcionesEntrarBus,
  corredor: CorredorBus = corredorNode,
): Promise<RespuestaBus> {
  const args = [
    "entrar",
    `--canal=${o.canal}`,
    `--appid=${o.appid}`,
    `--a=${o.a}`,
    `--texto=${o.texto}`,
  ];
  if (o.tipo && o.tipo !== "texto") args.push(`--tipo=${o.tipo}`);
  if (o.hilo) args.push(`--hilo=${o.hilo}`);
  if (o.de) args.push(`--de=${o.de}`);
  return await ejecutarBus(args, corredor);
}

/** La línea que resume una respuesta del bus (para el log y para la consola). */
export function resumenBus(r: RespuestaBus): string {
  if (r.ok) return `enviado (${r.codigo})`;
  return `fallo (${r.codigo}): ${r.error ?? "sin mensaje"}`;
}
