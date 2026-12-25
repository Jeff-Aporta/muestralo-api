/**
 * Configuración: entorno (`/etc/whatsapp-bot/whatsapp.env` en el VPS) + secretos (sección `whatsapp` de
 * `WA_SECRETS`, por defecto `~/.dsh/secrets/secrets.json`). `deno task secretos` imprime un resumen sin secretos.
 *
 * ESPEJO LOCAL: `WA_ENV_FILE` (o `env/local.env` si existe) es un fichero de entorno cuyas variables son el
 * valor por defecto de las que falten en el entorno real. Así el PC corre el bot con la MISMA configuración
 * que el VPS, sin rutas fijas del VPS en el código.
 */
import { join } from "@std/path";
import { readEnvironment } from "./environment.ts";
import type { Config } from "./schemas.ts";
import type { Secrets } from "./schemas.ts";

/** La raíz del repo (para las rutas por defecto: `apps/`, `datos/`, `config/`). */
export function raizRepo(): string {
  return new URL("../..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
}

/**
 * LA CARPETA DE LAS APPS DEL REPO (por defecto `apps/`).
 *
 * Aquí vive TODA la lógica de apps (el `app.yml` y el `contract.md` de cada una). En la raíz del repo no hay
 * lógica de apps: solo el bot, las utilidades, las guías, la configuración y los datos.
 */
export function routeAppsPorDefecto(raiz: string): string {
  return join(raiz, "apps");
}

/** Ruta del secrets.json (fuera del repo). */
export function secretsPath(): string {
  const propio = Deno.env.get("WA_SECRETS");
  if (propio) return propio;
  const casa = Deno.env.get("HOME") ?? Deno.env.get("USERPROFILE") ?? ".";
  return join(casa, ".dsh", "secrets", "secrets.json");
}

/** La sección `whatsapp` del secrets.json (vacía si no hay fichero). */
export function loadSecrets(route = secretsPath()): Secrets {
  try {
    const bruto = JSON.parse(Deno.readTextFileSync(route));
    return (bruto.whatsapp ?? {}) as Secrets;
  } catch {
    return {};
  }
}

/** Token para un número: el del entorno, el nombrado por el número, o el primero. */
export function tokenFor(sec: Secrets, iphone: string): string {
  const env = Deno.env.get("WA_TOKEN");
  if (env) return env;
  const name = sec.numeros?.find((n) => n.phone_number_id === iphone)?.token;
  const elegido = name ? sec.tokens?.find((t) => t.nombre === name) : undefined;
  const t = elegido?.token ?? sec.tokens?.find((x) => x?.token)?.token;
  if (!t) throw new Error(`No hay WA_TOKEN ni token en ${secretsPath()}`);
  return t;
}

/** El fichero de entorno del espejo local (`WA_ENV_FILE` o `env/local.env` si existe). */
export function routeEnvFile(): string {
  const propio = Deno.env.get("WA_ENV_FILE");
  if (propio) return propio;
  const porDefecto = join(raizRepo(), "env", "local.env");
  try {
    Deno.statSync(porDefecto);
    return porDefecto;
  } catch {
    return "";
  }
}

/** Configuración efectiva del proceso. */
export function loadConfig(sec: Secrets): Config {
  const raiz = raizRepo();
  const file = readEnvironment(routeEnvFile());
  const env = (k: string, def: string): string => Deno.env.get(k) ?? file[k] ?? def;
  // LA CARPETA DE ESTADO: donde se escriben la base, los ficheros de trabajo y los contadores del bot.
  // Por defecto, `datos/` del propio bot; en producción se pone fuera del repo (`WA_ESTADO_DIR`), porque aquí no
  // entran datos de clientes ni ficheros de trabajo.
  const data = env("WA_ESTADO_DIR", join(raiz, "datos"));
  return {
    puerto: Number(env("PORT", "8787")),
    host: env("HOST", "127.0.0.1"),
    version: env("WA_VERSION", "v25.0"),
    db: env("WA_DB", join(data, "whatsapp.sqlite")),
    appsDir: env("WA_APPS_DIR", routeAppsPorDefecto(raiz)),
    adminToken: env("WA_ADMIN_TOKEN", ""),
    verifyToken: env("WA_VERIFY_TOKEN", sec.verify_token ?? ""),
    appSecret: env("WA_APP_SECRET", sec.app_secret ?? ""),
    dshBin: env("WA_DSH_BIN", "dsh"),
    dshCwd: env("WA_DSH_CWD", join(data, "dsh")),
    dshEnv: env("WA_DSH_ENV", ""),
    dshPerfilRespaldo: env("WA_DSH_PERFIL_RESPALDO", ""),
    dshTimeoutMs: Number(env("WA_DSH_TIMEOUT_MS", "180000")),
    concurrencia: Math.max(1, Number(env("WA_CONCURRENCIA", "2"))),
    marcarLeido: env("WA_MARCAR_LEIDO", "1") !== "0",
    autorespuesta: env("WA_AUTORESPUESTA", "1") !== "0",
    // LA RESPUESTA AUTOMÁTICA (la que el autor prohibió el 22-dic-2026): apagada por defecto.
    // Con ella apagada, el bot no contesta solo: el webhook guarda el mensaje y el DESPERTADOR deja
    // recomendaciones para el asesor (que decide). Para volver a contestar solo hay que encenderla a mano.
    respuestaAutomatica: env("WA_RESPUESTA_AUTOMATICA", "0") !== "0",
    // EL DESPERTADOR: encendido por defecto (es lo que deja las recomendaciones para el asesor).
    despertadorActivo: env("WA_DESPERTADOR", "1") !== "0",
    despertadorTimeoutMs: Number(env("WA_DESPERTADOR_TIMEOUT_MS", env("WA_DSH_TIMEOUT_MS", "180000"))),
    despertadorMaxChars: Number(env("WA_DESPERTADOR_MAX_CHARS", "24000")),
    envFile: routeEnvFile(),
    ramas: env("WA_RAMAS", join(raiz, "config", "branches.yml")),
    crmApi: env("WA_CRM_API", ""),
    canalToken: env("WA_CANAL_TOKEN", ""),
    crmToken: env("WA_CRM_TOKEN", ""),
    crmLlave: env("WA_CRM_LLAVE", ""),
    archivoErrores: env("WA_ERRORES", join(data, "errores.json")),
    archivoOtp: env("WA_OTP", join(data, "otp.json")),
    archivoClientes: env("WA_CLIENTES", join(data, "clientes.json")),
    archivoPendientes: env("WA_PENDIENTES", join(data, "pendientes.json")),
    dshModeloBin: env("WA_DSH_MODELO_BIN", ""),
    dshModeloArgs: env("WA_DSH_MODELO_ARGS", ""),
    dshModelosDir: env("WA_DSH_MODELOS_DIR", ""),
    dshModeloEstado: env("WA_DSH_MODELO_ESTADO", ""),
    subagenteTimeoutMs: Number(env("WA_SUBAGENTE_TIMEOUT_MS", env("WA_DSH_TIMEOUT_MS", "180000"))),
    plantillas: env("WA_PLANTILLAS", "1") !== "0",
    archivoIntentos: env("WA_INTENTOS", join(data, "intentos.json")),
    archivoRiesgo: env("WA_RIESGO", join(data, "riesgo.json")),
    archivoSeguimiento: env("WA_SEGUIMIENTO", join(data, "seguimiento.json")),
    archivoTema: env("WA_TEMA", join(data, "tema.json")),
    seguimientoMs: Number(env("WA_SEGUIMIENTO_MS", "120000")),
    roots: env("WA_ROOTS", "573107257814").split(",").map((t) => t.trim()).filter(Boolean),
    appGenerica: env("WA_APP_GENERICA", "chat-assistant").trim() || "chat-assistant",
    // EL REGISTRO GENERAL (el del meta repo `muestralo-full`): dónde está su base y si se lee.
    // El flag va APAGADO por defecto: con él apagado, el bot se comporta exactamente igual que antes.
    registroDb: env("WA_REGISTRO_DB", ""),
    registroActivo: env("WA_REGISTRO_ACTIVO", "0") !== "0",
    // EL REGISTRO CENTRAL DEL BUS (la base de cada app): el flag va APAGADO por defecto. Con el flag apagado,
    // el bot NO abre ninguna base del sistema central y se comporta exactamente igual que antes.
    busRegistro: env("WA_BUS_REGISTRO", "0") !== "0",
    urlBase: env("WA_URL_BASE", ""),
    cdnCarpeta: env("WA_CDN_CARPETA", "public"),
    cdnPrefijo: env("WA_CDN_PREFIJO", "wa"),
  };
}

/** Resumen sin secretos (para que cualquier agente sepa qué hay). */
export function summary(sec: Secrets): Record<string, unknown> {
  return {
    ruta: secretsPath(),
    app_id: sec.app_id ?? null,
    waba_id: sec.waba_id ?? null,
    wabas: sec.wabas ?? [],
    numeros: sec.numeros ?? [],
    tokens: (sec.tokens ?? []).map((t) => ({ nombre: t.nombre, tipo: t.tipo, caducidad: t.caducidad, largo: t.token?.length ?? 0 })),
    app_secret: sec.app_secret ? "configurado" : "PENDIENTE",
    verify_token: sec.verify_token ? "configurado" : "PENDIENTE",
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(summary(loadSecrets()), null, 2));
}
