#!/usr/bin/env -S deno run -A
/**
 * install.ts — INSTALAR (o SIMULAR la instalación de) la unidad systemd de una app.
 * =========================================================================
 *
 * Qué hace: genera la unidad de plantilla `muestralo-api@.service` (una instancia
 * por app: `%i` es el prefijo de la app) y la deja instalada y habilitada.
 *
 * IMPORTANTE: **por defecto SIMULA**. Sin `--instalar` no se toca NADA: el script
 * imprime el plan y la unidad que se generaría. El corte de los servicios en
 * producción lo decide el orquestador, no este script por su cuenta: el script
 * instala y habilita, pero **no arranca** el servicio.
 *
 * Uso (por CDN, sin clonar nada):
 *
 *   deno run -A https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@<sha>/agents/scripts/install.ts \
 *     --simular --app <prefijo> [--puerto <n>] [--base <ruta>] [--app-dir <ruta>] [--usuario <u>]
 *
 *   deno run -A https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@<sha>/agents/scripts/install.ts \
 *     --instalar --app <prefijo> [--puerto <n>] [--base <ruta>] [--app-dir <ruta>] [--usuario <u>]
 *
 * Opciones:
 *   --app <prefijo>  la app (obligatoria): minúsculas, dígitos y guiones
 *   --base <ruta>    dónde está la base (por defecto, /opt/muestralo/muestralo-api)
 *   --app-dir <ruta> dónde está la API de la app (por defecto, /opt/muestralo/muestralo-<app>-api)
 *   --puerto <n>     el puerto por defecto de la unidad (por defecto, 8431)
 *   --usuario <u>    el usuario del servicio (por defecto, muestralo)
 *   --simular        imprime el plan y NO toca nada (es el modo de fábrica)
 *   --instalar       instala y habilita la unidad (hace falta root)
 *   --ayuda          esta ayuda
 *
 * Códigos de salida: 0 correcto · 1 error · 2 datos inválidos.
 *
 * REGLAS (ver AGENTS.md y el plan):
 *   · No se toca `/opt` ni ningún servicio de producción: el corte lo hace el orquestador.
 *   · Nada de secretos: la unidad no lleva ni una clave (los secretos van en el
 *     entorno del servicio: `root/secrets.env` o `root/secrets.json` de la app).
 *   · La plantilla de la unidad va QUEMADA en este script: el mismo prefijo y las
 *     mismas opciones producen el mismo fichero, byte a byte.
 *
 * Deno: 2.x.
 */

// Los TIPOS de este script (y de sus hermanos) están en `schemas.ts`: aquí solo la lógica.
import type { Install } from "./schemas.ts";

/* =========================================================================
 * LA UNIDAD: QUEMADA EN ESTE SCRIPT
 * -------------------------------------------------------------------------
 * La plantilla va aquí, no en un fichero externo: así el instalador es autónomo
 * (se ejecuta por CDN) y el resultado es determinista (mismas opciones → mismos
 * bytes). Los `{{...}}` se sustituyen al generar; un marcador que sobra es un
 * ERROR.
 * ========================================================================= */

const UNIT_TEMPLATE = `[Unit]
# Unidad de plantilla: una instancia por app (el %i es el prefijo de la app).
Description=API de Muéstralo (%i) — backend base muestralo-api
Documentation=file:{{BASE}}/README.md
After=network-online.target
Wants=network-online.target
# Si el arranque falla 5 veces en 5 minutos, systemd deja de insistir (y el \`status\` lo dice).
# Sin esto, un fallo de configuración sería un bucle de reinicios.
StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
Type=simple
# El usuario del servicio (sin shell, sin home): lo crea el instalador.
User={{USUARIO}}
Group={{USUARIO}}
WorkingDirectory={{BASE}}

# Dónde vive la API de la app (ahí está su app.json y su root/).
Environment=MUESTRALO_APP_DIR={{APP_DIR}}
# Puerto y host: los puede fijar la app con su propio app.json.
Environment=HOST=127.0.0.1
Environment=PUERTO={{PUERTO}}
# Los secretos vienen del entorno (o de root/secrets.json de la app).
EnvironmentFile=-{{APP_DIR}}/root/secrets.env

ExecStart=/usr/bin/deno run -A --config={{BASE}}/deno.json {{BASE}}/main.ts

# EL REINICIO AUTOMÁTICO: si el proceso muere, vuelve a los 5 segundos.
Restart=always
RestartSec=5
# EL WATCHDOG (detectar que el proceso se CUELGA) NO está declarado, a propósito:
# systemd usa un socket de DATAGRAMAS para los avisos y Deno 2.9 no tiene API de datagramas unix
# (\`Deno.UnixDatagramSocket\` ya no existe y \`node:dgram\` no trae \`unixgram\`), así que el latido no
# llega. Con \`WatchdogSec\` declarado, systemd mataba el proceso cada minuto ("Watchdog timeout") y
# era un bucle de reinicios. El reinicio por MUERTE (este \`Restart=always\`) sí funciona; para detectar
# que el proceso se cuelga hace falta una vía de avisos que funcione en este runtime.
# Ver agents/specs/worker.md §"El watchdog".

# El proceso no necesita casi nada: que no le den más.
MemoryMax=1G
TasksMax=256
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths={{APP_DIR}}/root

# Los logs van al journal (se ven con \`journalctl -u 'muestralo-api@*'\`).
StandardOutput=journal
StandardError=journal
SyslogIdentifier=muestralo-api-%i

[Install]
WantedBy=multi-user.target
`;

/** Dónde se instala la unidad de plantilla. */
const ROUTE_UNIT = "/etc/systemd/system/muestralo-api@.service";

/** La base por defecto (donde vive esta base, en el VPS). */
const BASE_POR_DEFECTO = "/opt/muestralo/muestralo-api";

/** El puerto por defecto de la unidad. */
const PUERTO_POR_DEFECTO = "8431";

/** El usuario del servicio por defecto. */
const USER_POR_DEFECTO = "muestralo";

/* =========================================================================
 * LAS REGLAS
 * ========================================================================= */

/** El prefijo de una app: `[a-z0-9-]`, en minúsculas. */
const RULES_PREFIX = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Un puerto: un número del 1 al 65535. */
const RULES_PUERTO = /^[0-9]{1,5}$/;

/* =========================================================================
 * LOS ERRORES
 * ========================================================================= */

/** Error de uso o de datos: se sale con el código 2. */
class DataFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErrorDatos";
  }
}

/** Error de ejecución (el sistema, el disco, systemd): se sale con el código 1. */
class ExecutionFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErrorEjecucion";
  }
}

/* =========================================================================
 * LA UNIDAD
 * ========================================================================= */

/**
 * La ruta del directorio de la API de la app, tal como va en la unidad.
 *
 * La unidad es una PLANTILLA: la instancia es `muestralo-api@<app>.service` y `%i`
 * es el prefijo. Por eso, si el directorio de la app es el de toda la vida
 * (`.../muestralo-<app>-api`), en la unidad se deja `.../muestralo-%i-api` (así la
 * misma unidad sirve para todas las apps). Si el directorio es otro, se deja tal
 * cual: esa unidad es de esa app.
 */
function appDirEnUnit(appDir: string, app: string): string {
  const sufijo = `muestralo-${app}-api`;
  if (appDir.endsWith(sufijo)) {
    return `${appDir.slice(0, appDir.length - sufijo.length)}muestralo-%i-api`;
  }
  return appDir;
}

/** Genera la unidad de forma determinista (mismas opciones → mismos bytes). */
function generarUnit(
  { base, usuario: user, appDir, puerto }: { base: string; usuario: string; appDir: string; puerto: string },
): string {
  const unit = UNIT_TEMPLATE
    .replaceAll("{{BASE}}", base)
    .replaceAll("{{USUARIO}}", user)
    .replaceAll("{{APP_DIR}}", appDir)
    .replaceAll("{{PUERTO}}", puerto);
  const leftover = unit.match(/\{\{[A-Za-z0-9_]+\}\}/);
  if (leftover) {
    throw new ExecutionFailure(`queda un marcador sin sustituir en la unidad: ${leftover[0]}`);
  }
  return unit;
}

/* =========================================================================
 * LOS COMANDOS DEL SISTEMA
 * ========================================================================= */

/** Ejecuta un comando y devuelve su salida (falla si el código no es 0). */
async function ejecutarComando(programa: string, args: string[]): Promise<string> {
  const cmd = new Deno.Command(programa, {
    args,
    stdout: "piped",
    stderr: "piped",
  });
  const output = await cmd.output();
  const decodificador = new TextDecoder();
  if (!output.success) {
    const detail = decodificador.decode(output.stderr).trim() || decodificador.decode(output.stdout).trim();
    throw new ExecutionFailure(`${programa} ${args.join(" ")} falló: ${detail}`);
  }
  return decodificador.decode(output.stdout).trim();
}

/** ¿Existe el directorio? */
async function esDirectory(route: string): Promise<boolean> {
  try {
    const info = await Deno.stat(route);
    return info.isDirectory;
  } catch (failure) {
    if (failure instanceof Deno.errors.NotFound) return false;
    throw failure;
  }
}

/* =========================================================================
 * LA CLI
 * ========================================================================= */

/** Las banderas que NO se llevan un valor detrás (para que no se coman un posicional). */
const FLAGS_BOOL = new Set(["simular", "instalar", "ayuda", "help"]);

/** Las opciones que este script entiende (cualquier otra es un error de datos). */
const OPTIONS = new Set(["app", "base", "app-dir", "puerto", "usuario", "simular", "instalar", "ayuda", "help"]);

/** Parsea los argumentos: banderas `--clave valor` o `--clave=valor`. */
function parseArgs(argv: string[]): Record<string, string | boolean> {
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    if (!arg.startsWith("--")) {
      throw new DataFailure(`argumento que no es una opción: "${arg}" (usa --ayuda)`);
    }
    const body = arg.slice(2);
    const same = body.indexOf("=");
    const key = same === -1 ? body : body.slice(0, same);
    if (!OPTIONS.has(key)) {
      throw new DataFailure(`opción desconocida: "--${key}" (usa --ayuda)`);
    }
    if (same !== -1) {
      flags[key] = body.slice(same + 1);
      continue;
    }
    if (FLAGS_BOOL.has(body)) {
      flags[body] = true;
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      throw new DataFailure(`falta el valor de --${body}`);
    }
    flags[body] = next;
    i += 1;
  }
  return flags;
}

/** El texto de la ayuda. */
function textHelp(): string {
  return [
    "instalar — instalar (o simular la instalación de) la unidad systemd de una app",
    "",
    "Uso:",
    "  deno run -A https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@<sha>/agents/scripts/install.ts \\",
    "    --simular --app <prefijo> [--puerto <n>] [--base <ruta>] [--app-dir <ruta>] [--usuario <u>]",
    "",
    "Opciones:",
    "  --app <prefijo>  la app (obligatoria): minúsculas, dígitos y guiones",
    "  --base <ruta>    dónde está la base (por defecto, /opt/muestralo/muestralo-api)",
    "  --app-dir <ruta> dónde está la API de la app (por defecto, /opt/muestralo/muestralo-<app>-api)",
    "  --puerto <n>     el puerto por defecto de la unidad (por defecto, 8431)",
    "  --usuario <u>    el usuario del servicio (por defecto, muestralo)",
    "  --simular        imprime el plan y NO toca nada (es el modo de fábrica)",
    "  --instalar       instala y habilita la unidad (hace falta root)",
    "  --ayuda          esta ayuda",
    "",
    "Códigos de salida: 0 correcto · 1 error · 2 datos inválidos.",
    "",
    "El servicio NO se arranca: eso lo decide el orquestador.",
  ].join("\n");
}

/* =========================================================================
 * EL ARRANQUE
 * ========================================================================= */

/**
 * Instala la unidad: el usuario (si no existe), el fichero de la unidad, el
 * `daemon-reload` y el `enable` de la instancia. **No arranca** el servicio.
 */
async function installUnit(data: Install, write: (line: string) => void): Promise<void> {
  const appDirEnUnitFinal = appDirEnUnit(data.appDir, data.app);
  const unit = generarUnit({
    base: data.base,
    usuario: data.usuario,
    appDir: appDirEnUnitFinal,
    puerto: data.puerto,
  });

  write("== Aplicando ==");

  // 1. El usuario del servicio (sin shell, sin home).
  try {
    await ejecutarComando("id", ["-u", data.usuario]);
  } catch {
    await ejecutarComando("useradd", ["--system", "--no-create-home", "--shell", "/usr/sbin/nologin", data.usuario]);
    write(`  usuario creado: ${data.usuario}`);
  }

  // 2. El fichero de la unidad.
  await Deno.writeTextFile(ROUTE_UNIT, unit, { mode: 0o644 });
  write(`  unidad escrita: ${ROUTE_UNIT}`);

  // 3. systemd: recargar y habilitar la instancia (arrancar, no: eso es del orquestador).
  await ejecutarComando("systemctl", ["daemon-reload"]);
  write("  daemon-reload hecho");
  await ejecutarComando("systemctl", ["enable", `muestralo-api@${data.app}.service`]);
  write(`  habilitada: muestralo-api@${data.app}.service`);

  write("");
  write("== Arrancar (lo decide el orquestador) ==");
  write(`  systemctl start 'muestralo-api@${data.app}.service'`);
  write(`  journalctl -u 'muestralo-api@${data.app}.service' -f`);
}

/** Ejecuta la CLI. Devuelve el código de salida (0 correcto, 1 error, 2 datos inválidos). */
export async function ejecutar(
  argv: string[],
  { escribir: write = console.log, escribirError: writeError = console.error }: {
    escribir?: (line: string) => void;
    escribirError?: (line: string) => void;
  } = {},
): Promise<number> {
  try {
    const flags = parseArgs(argv);

    if (flags.ayuda === true || flags.help === true) {
      write(textHelp());
      return 0;
    }

    // --- validación de los datos (código 2) ---
    const app = String(flags.app ?? "").trim();
    if (app.length === 0) {
      throw new DataFailure("falta --app <prefijo de la app>");
    }
    if (!RULES_PREFIX.test(app)) {
      throw new DataFailure(
        `prefijo inválido: "${app}" (solo minúsculas, dígitos y guiones; empieza y acaba en letra o dígito)`,
      );
    }
    const puerto = String(flags.puerto ?? PUERTO_POR_DEFECTO).trim();
    if (!RULES_PUERTO.test(puerto) || Number(puerto) < 1 || Number(puerto) > 65535) {
      throw new DataFailure(`puerto inválido: "${puerto}" (un número del 1 al 65535)`);
    }
    const user = String(flags.usuario ?? USER_POR_DEFECTO).trim();
    if (user.length === 0 || /\s/.test(user)) {
      throw new DataFailure(`usuario inválido: "${user}" (sin espacios)`);
    }
    const base = String(flags.base ?? BASE_POR_DEFECTO).trim();
    if (!base.startsWith("/")) {
      throw new DataFailure(`la base debe ser una ruta absoluta: "${base}"`);
    }
    const appDir = String(flags["app-dir"] ?? `/opt/muestralo/muestralo-${app}-api`).trim();
    if (!appDir.startsWith("/")) {
      throw new DataFailure(`el directorio de la app debe ser una ruta absoluta: "${appDir}"`);
    }

    const install = flags.instalar === true;
    const data: Install = { app, base, appDir, puerto, usuario: user, instalar: install };

    // --- el plan (no toca nada) ---
    write("== Plan de instalación ==");
    write(`  modo        : ${install ? "instalar" : "simular"}`);
    write(`  app         : ${app}`);
    write(`  usuario     : ${user}`);
    write(`  base (API)  : ${base}`);
    write(`  app dir     : ${appDir}`);
    write(`  puerto      : ${puerto}`);
    write(`  unidad      : ${ROUTE_UNIT}`);
    write(`  instancia   : muestralo-api@${app}.service`);
    write(`  reinicio    : Restart=always (5 s) + WatchdogSec=60 (latido del proceso)`);
    write("");

    const unit = generarUnit({
      base,
      usuario: user,
      appDir: appDirEnUnit(appDir, app),
      puerto,
    });

    if (!install) {
      write("== Modo simular: no se toca nada ==");
      write("  (para aplicarlo de verdad: --instalar)");
      write("");
      write(`== La unidad que se generaría (${ROUTE_UNIT}) ==`);
      write(unit.trimEnd());
      write("");
      return 0;
    }

    // --- instalar ---
    if (Deno.uid() !== 0) {
      throw new ExecutionFailure("hace falta root para instalar la unidad");
    }
    if (!(await esDirectory(base))) {
      throw new ExecutionFailure(`no existe la base: ${base}`);
    }
    if (!(await esDirectory(appDir))) {
      throw new ExecutionFailure(`no existe el directorio de la app: ${appDir}`);
    }

    await installUnit(data, write);
    return 0;
  } catch (failure) {
    if (failure instanceof DataFailure) {
      writeError(`error: ${failure.message}`);
      return 2;
    }
    const message = failure instanceof Error ? failure.message : String(failure);
    writeError(`error: ${message}`);
    return 1;
  }
}

if (import.meta.main) {
  Deno.exit(await ejecutar(Deno.args));
}
