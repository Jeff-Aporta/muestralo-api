/**
 * whatsapp-bot: gateway multi-número de WhatsApp Cloud API (una app de Meta, N números → N apps) con almacenamiento
 * en el plugin `whatsapp` de ESTE repo (`plugin/whatsapp/`) y respuestas del bot dsh.
 *
 * La cascada: guardián (src/core/guard.ts, le pregunta al CRM) → reglas del registro de bifurcaciones → clasificación (local → modelo)
 * → (si toca) sub-agente con el modelo que dice el registro → acción real (api-crm o cola local de errores).
 * `deno task iniciar` · ver README.md.
 */
import { dirname } from "@std/path";
import { openDatabase } from "./open-database.ts";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";
import { createAcortador } from "../gateway/shortener.ts";
import { createCdn } from "../gateway/public.ts";
import { loadApps } from "../gateway/apps.ts";
import { cfgOfPlugin } from "../gateway/apps.ts";
import { createBotDsh } from "../agent/dsh-bot.ts";
import { createQueue } from "./queue.ts";
import { loadConfig } from "./config.ts";
import { loadSecrets } from "./config.ts";
import { tokenFor } from "./config.ts";
import { createGateway } from "../gateway/gateway.ts";
import { VERSION } from "../gateway/gateway.ts";
import { createBusinessProfileService } from "../gateway/business-profile.ts";
import { createAssignment } from "../gateway/assignment.ts";
import { lookupNumberMeta } from "../gateway/graph.ts";
import { createEnviador } from "../gateway/graph.ts";
import { createSubidorMedio } from "../gateway/graph.ts";
import { createDescargadorMedio } from "../gateway/graph.ts";
import { log } from "./log.ts";
import { logFailure } from "./log.ts";
import { createCrmClient } from "../payments/crm-api.ts";
import { createClientsStorage } from "../clients/clients.ts";
import { createQueueErrors } from "./errors.ts";
import { createEnrutador } from "../agent/router.ts";
import { createClassifierLocal } from "../agent/classifier.ts";
import { createDetectorLanguage } from "../agent/language.ts";
import { createStorageOtp } from "../clients/otp.ts";
import { createPending } from "./pending.ts";
import { loadRegistry } from "../gateway/branches.ts";
import { createLauncher } from "../agent/launcher.ts";
import { sondearModelo } from "../agent/launcher.ts";
import { createGuardian } from "./guard.ts";
import { createDespertador } from "../agent/despertador.ts";
import { createAttemptsRegistry } from "./attempts.ts";
import { createResolvedorRoles } from "../clients/roles.ts";
import { createTracking } from "../payments/tracking.ts";
import { reviewTracking } from "../payments/tracking.ts";
import { createStorageTopic } from "../agent/topic-filter.ts";
import { createFilterTopic } from "../agent/topic-filter.ts";
import { createDecideTopic } from "../agent/topic-filter.ts";
import { createClientAccess } from "../clients/access.ts";
import { createClientIdentity } from "../clients/identity.ts";
import { createRiskRegistry } from "../payments/risk.ts";
import { createClientProfile } from "../clients/profile.ts";
import { createEmbebedorLocal } from "../agent/clean-response.ts";
import { createRegistry } from "./registry.ts";
import { createCentralRegistry } from "./central.ts";
import { raizRepo } from "./config.ts";
import { createTranscriptor } from "../agent/stt.ts";

export * from "../gateway/gateway.ts";

/** Arranca el proceso: base + seed, gateway, servidor HTTP y apagado ordenado. */
async function main(): Promise<void> {
  const sec = loadSecrets();
  const cfg = loadConfig(sec);
  const apps = loadApps(cfg.appsDir);
  const registry = loadRegistry(cfg.ramas);
  await Deno.mkdir(dirname(cfg.db), { recursive: true });
  const db = openDatabase(cfg.db);
  const wa = createWhatsapp({ db, cfg: cfgOfPlugin(apps, sec, cfg.appGenerica) });
  await wa.seed();
  // EL ACORTADOR DE ENLACES: la URL corta que se manda al cliente (el enlace directo de la pasarela no sale nunca).
  const acortador = await createAcortador({ db, basePublica: cfg.urlBase });
  // EL CDN: los archivos que publica el bot (la página que resuelve los enlaces cortos).
  const cdn = createCdn({ db, carpeta: cfg.cdnCarpeta, prefijo: cfg.cdnPrefijo });
  const send = createEnviador(cfg.version, (iphone) => tokenFor(sec, iphone));
  const cortesia = createEnviador(cfg.version, (iphone) => tokenFor(sec, iphone), { intentos: 1, msEntreEnvios: 0 });
  const queue = createQueue(cfg.concurrencia);
  const crm = createCrmClient(cfg);
  const errors = createQueueErrors(cfg.archivoErrores);
  const otp = createStorageOtp(cfg.archivoOtp);
  const pending = createPending(cfg.archivoPendientes);
  const clients = createClientsStorage(cfg.archivoClientes);
  const bot = createBotDsh(cfg, registry.charla.modelo);
  const attempts = createAttemptsRegistry(cfg.archivoIntentos);
  const riesgo = createRiskRegistry(cfg.archivoRiesgo);
  const tracking = createTracking(cfg.archivoSeguimiento);
  // EL CLASIFICADOR LOCAL (el de la máquina): va antes que el modelo en la ELECCIÓN DE RAMA (tarea `enrutador`).
  const classifier = registry.clasificacion.localActivo
    ? createClassifierLocal({
      url: registry.clasificacion.localUrl,
      timeoutMs: registry.clasificacion.localTimeoutMs,
    })
    : null;
  // EL EMBEBEDOR LOCAL (bge-m3 multilingüe): el filtro de tema decide por significado (sin listas de frases) y
  // la fuga de prompt se detecta comparando la respuesta con las reglas del prompt.
  const embebedor = registry.clasificacion.localActivo ? createEmbebedorLocal(registry.clasificacion.localUrl) : null;
  const launcher = createLauncher(cfg);
  // EL FILTRO DE TEMA: avisa (una sola oración) de lo que no va con la app y, al tercer aviso, calla dos
  // horas. El contador y la penalización quedan guardados (por usuario y por app).
  const topic = registry.tema.activa
    ? createFilterTopic({
      ajustes: registry.tema,
      almacen: createStorageTopic(cfg.archivoTema),
      embebedor,
      decidir: createDecideTopic(launcher, {
        modelo: registry.clasificacion.pila || registry.clasificacion.modelo,
        perfil: registry.clasificacion.perfil,
        timeoutMs: registry.tema.timeoutMs,
      }),
    })
    : null;
  // LA IDENTIDAD (el mapa usuario↔apps y el nombre), EL ACCESO POR ENLACE y EL PERFIL EMBEBIDO (el embebedor de usuarios del CRM).
  const identidad = createClientIdentity(crm);
  const access = createClientAccess(crm);
  const profile = createClientProfile(crm);
  const enrutador = createEnrutador({
    cfg,
    registro: registry,
    lanzador: launcher,
    // El clasificador local (el servicio HTTP de la máquina): va antes que el modelo.
    clasificador: classifier ?? undefined,
    crm,
    errores: errors,
    otp,
    pendientes: pending,
    clientes: clients,
    roles: createResolvedorRoles(cfg.roots, crm),
    intentos: attempts,
    riesgo,
    seguimiento: tracking,
    acortador,
    tema: topic,
    acceso: access,
    identidad,
  });
  // LA TABLA DE ASIGNACIÓN: qué número atiende qué app. Se cambia EN CALIENTE (sin reiniciar) y un número sin app
  // asignada lo atiende el asistente genérico (la personalidad de «Jeff»).
  // EL REGISTRO GENERAL (el del meta repo `muestralo-full`): de SOLO LECTURA y detrás de un flag apagado por
  // defecto. Con el flag apagado no se abre y el bot se comporta EXACTAMENTE igual que antes.
  const generalRegistry = createRegistry({ ruta: cfg.registroDb, activo: cfg.registroActivo });
  // EL REGISTRO CENTRAL DEL BUS: las conversaciones, en la base de SU app (`apps/<slug>/db/<slug>.sqlite`; la
  // del perfil para `inbox`). Está APAGADO por defecto (WA_BUS_REGISTRO=0): apagado, el bot no abre ninguna base
  // del sistema central y se comporta EXACTAMENTE igual que antes.
  const central = createCentralRegistry({ activo: cfg.busRegistro, raiz: raizRepo() });
  const asignacion = createAssignment({
    wa,
    apps,
    appGenerica: cfg.appGenerica,
    // El teléfono visible y el nombre verificado del número (si Meta contesta; si no, se sigue sin ellos).
    consultarMeta: (iphone) => lookupNumberMeta(cfg.version, (i) => tokenFor(sec, i), iphone),
    registro: generalRegistry,
  });
  // El subidor de medios: sube el QR del cobro a Meta (WhatsApp no acepta el archivo en el mensaje).
  const gw = createGateway({
    cfg,
    wa,
    apps,
    enviar: send,
    cortesia,
    bot,
    cola: queue,
    enrutador,
    otp,
    errores: errors,
    registro: registry,
    intentos: attempts,
    subirMedio: createSubidorMedio(cfg.version, (iphone) => tokenFor(sec, iphone)),
    // LA NOTA DE VOZ: se descarga de Meta y se transcribe con el STT COMPARTIDO y gratis (Groq Whisper).
    stt: createTranscriptor(cfg),
    descargarMedio: createDescargadorMedio(cfg.version, (iphone) => tokenFor(sec, iphone)),
    acortador,
    cdn,
    identidad,
    perfil: profile,
    // EL DETECTOR DEL IDIOMA (lo dice el modelo): la respuesta sale en el idioma del cliente.
    idioma: createDetectorLanguage(launcher, {
      modelo: registry.clasificacion.pila || registry.clasificacion.modelo,
      perfil: registry.clasificacion.perfil,
      timeoutMs: Math.min(registry.clasificacion.timeoutMs, 30_000),
    }),
    riesgo,
    asignacion,
    // EL PERFIL DEL NEGOCIO (lo que el CRM pide por número): habla con la Graph API de Meta.
    businessProfile: createBusinessProfileService({
      version: cfg.version,
      tokenFor: (iphone) => tokenFor(sec, iphone),
      numeros: (sec.numeros ?? []).map((n) => n.phone_number_id),
    }),
    registroGeneral: generalRegistry,
    central,
    // EL DESPERTADOR: lo único que queda despierto con cada mensaje nuevo (una sesión acotada que deja
    // recomendaciones para el asesor; nunca manda nada).
    despertador: createDespertador({ cfg, launcher, crm, apps, guardian: createGuardian(cfg), modelo: registry.charla.modelo }),
    // EL EMBEBEDOR LOCAL (bge-m3 del clasificador): la fuga de prompt se detecta por significado, en cualquier idioma.
    embebedor,
  });
  // Seguimiento de tiquetes y cobros: cada cambio de estado se avisa al cliente (con la ventana de 24 h
  // abierta; fuera de ella, la plantilla de la app, y si no la hay, el aviso queda en cola).
  if (cfg.seguimientoMs > 0 && crm.hay) {
    setInterval(() => {
      reviewTracking(tracking, crm, (t, text, options) => gw.avisar(t.telefono, t.iapp, text, options)).catch((e) => logFailure("seguimiento", e));
    }, cfg.seguimientoMs);
  }
  globalThis.addEventListener("unhandledrejection", (ev) => {
    ev.preventDefault();
    logFailure("promesa_sin_atender", ev.reason);
  });
  const numbers = await wa.numeros();
  const asignadas = await asignacion.listar();
  // EL APP.YML NO PISA LA ASIGNACIÓN CALIENTE: si dicen cosas distintas, se dice en el log (para que no confunda).
  for (const a of apps) {
    for (const t of a.telefonos) {
      const row = asignadas.find((n) => n.iphone === t);
      if (row?.app && row.app !== a.slug) {
        log("asignacion_caliente_manda", { iphone: t, appyml: a.slug, app: row.app });
      }
    }
  }
  log("arranque", {
    version: VERSION,
    puerto: cfg.puerto,
    db: cfg.db,
    apps: apps.map((a) => a.slug),
    numeros: numbers.map((n) => `${n.iphone}→${n.app || "(sin app)"}`),
    appYaml: apps.filter((a) => a.telefonos.length).map((a) => `${a.slug}:${a.telefonos.join(",")}`),
    asignacion: asignadas.map((n) => `${n.iphone}→${n.app ?? "(sin app)"}⇒${n.appEfectiva ?? "(nadie)"}`),
    appGenerica: asignacion.generica,
    registroGeneral: generalRegistry.activo ? (generalRegistry.disponible ? "activo" : "activo (sin base legible)") : "apagado",
    registroCentral: central.activo ? "activo" : "apagado",
    firma: !!cfg.appSecret,
    autorespuesta: cfg.autorespuesta,
    respuestaAutomatica: cfg.respuestaAutomatica,
    despertador: cfg.despertadorActivo,
    ramas: registry.ramas.map((r) => `${r.id}:${r.modelo}`),
    crm: cfg.crmApi || "sin api (cola local de errores)",
    urlBase: acortador.base() || "(sin base: se deduce del host del tunel)",
    archivoEnv: cfg.envFile || "(ninguno)",
  });
  const servidor = Deno.serve({ port: cfg.puerto, hostname: cfg.host, onListen: () => log("escuchando", { host: cfg.host, puerto: cfg.puerto }) }, async (req) => {
    try {
      return await gw.fetch(req);
    } catch (e) {
      logFailure("http", e, { ruta: new URL(req.url).pathname });
      return new Response("Error", { status: 500 });
    }
  });
  const turnoff = async () => {
    log("apagando", { cola: queue.estado() });
    await servidor.shutdown();
    await queue.drenar(30_000);
    generalRegistry.cerrar();
    await db.destroy();
    Deno.exit(0);
  };
  Deno.addSignalListener("SIGINT", turnoff);
  if (Deno.build.os !== "windows") Deno.addSignalListener("SIGTERM", turnoff);
}

if (import.meta.main) await main();
