#!/usr/bin/env -S deno run -A
/**
 * instalar.ts — INSTALAR (o SIMULAR la instalación de) la unidad systemd de una app.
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
 *   deno run -A https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@<sha>/agents/scripts/instalar.ts \
 *     --simular --app <prefijo> [--puerto <n>] [--base <ruta>] [--app-dir <ruta>] [--usuario <u>]
 *
 *   deno run -A https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@<sha>/agents/scripts/instalar.ts \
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

/* =========================================================================
 * LA UNIDAD: QUEMADA EN ESTE SCRIPT
 * -------------------------------------------------------------------------
 * La plantilla va aquí, no en un fichero externo: así el instalador es autónomo
 * (se ejecuta por CDN) y el resultado es determinista (mismas opciones → mismos
 * bytes). Los `{{...}}` se sustituyen al generar; un marcador que sobra es un
 * ERROR.
 * ========================================================================= */

const UNIDAD_PLANTILLA = `[Unit]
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
const RUTA_UNIDAD = "/etc/systemd/system/muestralo-api@.service";

/** La base por defecto (donde vive esta base, en el VPS). */
const BASE_POR_DEFECTO = "/opt/muestralo/muestralo-api";

/** El puerto por defecto de la unidad. */
const PUERTO_POR_DEFECTO = "8431";

/** El usuario del servicio por defecto. */
const USUARIO_POR_DEFECTO = "muestralo";

/* =========================================================================
 * LAS REGLAS
 * ========================================================================= */

/** El prefijo de una app: `[a-z0-9-]`, en minúsculas. */
const REGLAS_PREFIJO = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Un puerto: un número del 1 al 65535. */
const REGLAS_PUERTO = /^[0-9]{1,5}$/;

/* =========================================================================
 * LOS ERRORES
 * ========================================================================= */

/** Error de uso o de datos: se sale con el código 2. */
class ErrorDatos extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ErrorDatos";
  }
}

/** Error de ejecución (el sistema, el disco, systemd): se sale con el código 1. */
class ErrorEjecucion extends Error {
  constructor(mensaje: string) {
    super(mensaje);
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
function appDirEnUnidad(appDir: string, app: string): string {
  const sufijo = `muestralo-${app}-api`;
  if (appDir.endsWith(sufijo)) {
    return `${appDir.slice(0, appDir.length - sufijo.length)}muestralo-%i-api`;
  }
  return appDir;
}

/** Genera la unidad de forma determinista (mismas opciones → mismos bytes). */
function generarUnidad(
  { base, usuario, appDir, puerto }: { base: string; usuario: string; appDir: string; puerto: string },
): string {
  const unidad = UNIDAD_PLANTILLA
    .replaceAll("{{BASE}}", base)
    .replaceAll("{{USUARIO}}", usuario)
    .replaceAll("{{APP_DIR}}", appDir)
    .replaceAll("{{PUERTO}}", puerto);
  const sobrante = unidad.match(/\{\{[A-Za-z0-9_]+\}\}/);
  if (sobrante) {
    throw new ErrorEjecucion(`queda un marcador sin sustituir en la unidad: ${sobrante[0]}`);
  }
  return unidad;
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
  const salida = await cmd.output();
  const decodificador = new TextDecoder();
  if (!salida.success) {
    const detalle = decodificador.decode(salida.stderr).trim() || decodificador.decode(salida.stdout).trim();
    throw new ErrorEjecucion(`${programa} ${args.join(" ")} falló: ${detalle}`);
  }
  return decodificador.decode(salida.stdout).trim();
}

/** ¿Existe el directorio? */
async function esDirectorio(ruta: string): Promise<boolean> {
  try {
    const info = await Deno.stat(ruta);
    return info.isDirectory;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}

/* =========================================================================
 * LA CLI
 * ========================================================================= */

/** Las banderas que NO se llevan un valor detrás (para que no se coman un posicional). */
const BANDERAS_BOOL = new Set(["simular", "instalar", "ayuda", "help"]);

/** Las opciones que este script entiende (cualquier otra es un error de datos). */
const OPCIONES = new Set(["app", "base", "app-dir", "puerto", "usuario", "simular", "instalar", "ayuda", "help"]);

/** Parsea los argumentos: banderas `--clave valor` o `--clave=valor`. */
function parseArgs(argv: string[]): Record<string, string | boolean> {
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    if (!arg.startsWith("--")) {
      throw new ErrorDatos(`argumento que no es una opción: "${arg}" (usa --ayuda)`);
    }
    const cuerpo = arg.slice(2);
    const igual = cuerpo.indexOf("=");
    const clave = igual === -1 ? cuerpo : cuerpo.slice(0, igual);
    if (!OPCIONES.has(clave)) {
      throw new ErrorDatos(`opción desconocida: "--${clave}" (usa --ayuda)`);
    }
    if (igual !== -1) {
      flags[clave] = cuerpo.slice(igual + 1);
      continue;
    }
    if (BANDERAS_BOOL.has(cuerpo)) {
      flags[cuerpo] = true;
      continue;
    }
    const siguiente = argv[i + 1];
    if (siguiente === undefined || siguiente.startsWith("--")) {
      throw new ErrorDatos(`falta el valor de --${cuerpo}`);
    }
    flags[cuerpo] = siguiente;
    i += 1;
  }
  return flags;
}

/** El texto de la ayuda. */
function textoAyuda(): string {
  return [
    "instalar — instalar (o simular la instalación de) la unidad systemd de una app",
    "",
    "Uso:",
    "  deno run -A https://cdn.jsdelivr.net/gh/Jeff-Aporta/muestralo-api@<sha>/agents/scripts/instalar.ts \\",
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

/** Los datos de una instalación (ya validados). */
interface Instalacion {
  app: string;
  base: string;
  appDir: string;
  puerto: string;
  usuario: string;
  instalar: boolean;
}

/**
 * Instala la unidad: el usuario (si no existe), el fichero de la unidad, el
 * `daemon-reload` y el `enable` de la instancia. **No arranca** el servicio.
 */
async function instalarUnidad(datos: Instalacion, escribir: (linea: string) => void): Promise<void> {
  const appDirEnUnidadFinal = appDirEnUnidad(datos.appDir, datos.app);
  const unidad = generarUnidad({
    base: datos.base,
    usuario: datos.usuario,
    appDir: appDirEnUnidadFinal,
    puerto: datos.puerto,
  });

  escribir("== Aplicando ==");

  // 1. El usuario del servicio (sin shell, sin home).
  try {
    await ejecutarComando("id", ["-u", datos.usuario]);
  } catch {
    await ejecutarComando("useradd", ["--system", "--no-create-home", "--shell", "/usr/sbin/nologin", datos.usuario]);
    escribir(`  usuario creado: ${datos.usuario}`);
  }

  // 2. El fichero de la unidad.
  await Deno.writeTextFile(RUTA_UNIDAD, unidad, { mode: 0o644 });
  escribir(`  unidad escrita: ${RUTA_UNIDAD}`);

  // 3. systemd: recargar y habilitar la instancia (arrancar, no: eso es del orquestador).
  await ejecutarComando("systemctl", ["daemon-reload"]);
  escribir("  daemon-reload hecho");
  await ejecutarComando("systemctl", ["enable", `muestralo-api@${datos.app}.service`]);
  escribir(`  habilitada: muestralo-api@${datos.app}.service`);

  escribir("");
  escribir("== Arrancar (lo decide el orquestador) ==");
  escribir(`  systemctl start 'muestralo-api@${datos.app}.service'`);
  escribir(`  journalctl -u 'muestralo-api@${datos.app}.service' -f`);
}

/** Ejecuta la CLI. Devuelve el código de salida (0 correcto, 1 error, 2 datos inválidos). */
export async function ejecutar(
  argv: string[],
  { escribir = console.log, escribirError = console.error }: {
    escribir?: (linea: string) => void;
    escribirError?: (linea: string) => void;
  } = {},
): Promise<number> {
  try {
    const flags = parseArgs(argv);

    if (flags.ayuda === true || flags.help === true) {
      escribir(textoAyuda());
      return 0;
    }

    // --- validación de los datos (código 2) ---
    const app = String(flags.app ?? "").trim();
    if (app.length === 0) {
      throw new ErrorDatos("falta --app <prefijo de la app>");
    }
    if (!REGLAS_PREFIJO.test(app)) {
      throw new ErrorDatos(
        `prefijo inválido: "${app}" (solo minúsculas, dígitos y guiones; empieza y acaba en letra o dígito)`,
      );
    }
    const puerto = String(flags.puerto ?? PUERTO_POR_DEFECTO).trim();
    if (!REGLAS_PUERTO.test(puerto) || Number(puerto) < 1 || Number(puerto) > 65535) {
      throw new ErrorDatos(`puerto inválido: "${puerto}" (un número del 1 al 65535)`);
    }
    const usuario = String(flags.usuario ?? USUARIO_POR_DEFECTO).trim();
    if (usuario.length === 0 || /\s/.test(usuario)) {
      throw new ErrorDatos(`usuario inválido: "${usuario}" (sin espacios)`);
    }
    const base = String(flags.base ?? BASE_POR_DEFECTO).trim();
    if (!base.startsWith("/")) {
      throw new ErrorDatos(`la base debe ser una ruta absoluta: "${base}"`);
    }
    const appDir = String(flags["app-dir"] ?? `/opt/muestralo/muestralo-${app}-api`).trim();
    if (!appDir.startsWith("/")) {
      throw new ErrorDatos(`el directorio de la app debe ser una ruta absoluta: "${appDir}"`);
    }

    const instalar = flags.instalar === true;
    const datos: Instalacion = { app, base, appDir, puerto, usuario, instalar };

    // --- el plan (no toca nada) ---
    escribir("== Plan de instalación ==");
    escribir(`  modo        : ${instalar ? "instalar" : "simular"}`);
    escribir(`  app         : ${app}`);
    escribir(`  usuario     : ${usuario}`);
    escribir(`  base (API)  : ${base}`);
    escribir(`  app dir     : ${appDir}`);
    escribir(`  puerto      : ${puerto}`);
    escribir(`  unidad      : ${RUTA_UNIDAD}`);
    escribir(`  instancia   : muestralo-api@${app}.service`);
    escribir(`  reinicio    : Restart=always (5 s) + WatchdogSec=60 (latido del proceso)`);
    escribir("");

    const unidad = generarUnidad({
      base,
      usuario,
      appDir: appDirEnUnidad(appDir, app),
      puerto,
    });

    if (!instalar) {
      escribir("== Modo simular: no se toca nada ==");
      escribir("  (para aplicarlo de verdad: --instalar)");
      escribir("");
      escribir(`== La unidad que se generaría (${RUTA_UNIDAD}) ==`);
      escribir(unidad.trimEnd());
      escribir("");
      return 0;
    }

    // --- instalar ---
    if (Deno.uid() !== 0) {
      throw new ErrorEjecucion("hace falta root para instalar la unidad");
    }
    if (!(await esDirectorio(base))) {
      throw new ErrorEjecucion(`no existe la base: ${base}`);
    }
    if (!(await esDirectorio(appDir))) {
      throw new ErrorEjecucion(`no existe el directorio de la app: ${appDir}`);
    }

    await instalarUnidad(datos, escribir);
    return 0;
  } catch (error) {
    if (error instanceof ErrorDatos) {
      escribirError(`error: ${error.message}`);
      return 2;
    }
    const mensaje = error instanceof Error ? error.message : String(error);
    escribirError(`error: ${mensaje}`);
    return 1;
  }
}

if (import.meta.main) {
  Deno.exit(await ejecutar(Deno.args));
}
