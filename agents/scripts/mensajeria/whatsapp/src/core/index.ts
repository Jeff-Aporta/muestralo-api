/**
 * whatsapp-bot: gateway multi-número de WhatsApp Cloud API (una app de Meta, N números → N apps) con almacenamiento
 * en el plugin `whatsapp` de ESTE repo (`plugin/whatsapp/`) y respuestas del bot dsh.
 *
 * La cascada: guardián (src/seguridad.ts) → reglas del registro de bifurcaciones → clasificación (local → modelo)
 * → (si toca) sub-agente con el modelo que dice el registro → acción real (api-crm o cola local de errores).
 * `deno task iniciar` · ver README.md.
 */
import { dirname } from "@std/path";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { crearWhatsapp } from "../../plugin/whatsapp/server.ts";
import { crearAcortador } from "../gateway/shortener.ts";
import { crearCdn } from "../gateway/public.ts";
import { cargarApps } from "../gateway/apps.ts";
import { cfgDePlugin } from "../gateway/apps.ts";
import { crearBotDsh } from "../agent/dsh-bot.ts";
import { crearCola } from "./queue.ts";
import { cargarConfig } from "./config.ts";
import { cargarSecretos } from "./config.ts";
import { tokenPara } from "./config.ts";
import { crearGateway } from "../gateway/gateway.ts";
import { VERSION } from "../gateway/gateway.ts";
import { crearAsignacion } from "../gateway/assignment.ts";
import { consultarNumeroMeta } from "../gateway/graph.ts";
import { crearEnviador } from "../gateway/graph.ts";
import { crearSubidorMedio } from "../gateway/graph.ts";
import { crearDescargadorMedio } from "../gateway/graph.ts";
import { log } from "./log.ts";
import { logError } from "./log.ts";
import { crearClienteCrm } from "../payments/crm-api.ts";
import { crearAlmacenClientes } from "../clients/clients.ts";
import { crearColaErrores } from "./errors.ts";
import { crearEnrutador } from "../agent/router.ts";
import { crearClasificadorLocal } from "../agent/classifier.ts";
import { crearDetectorIdioma } from "../agent/language.ts";
import { crearAlmacenOtp } from "../clients/otp.ts";
import { crearPendientes } from "./pending.ts";
import { cargarRegistro } from "../gateway/branches.ts";
import { crearLanzador } from "../agent/launcher.ts";
import { sondearModelo } from "../agent/launcher.ts";
import { crearRegistroIntentos } from "./attempts.ts";
import { crearResolvedorRoles } from "../clients/roles.ts";
import { crearSeguimiento } from "../payments/tracking.ts";
import { revisarSeguimiento } from "../payments/tracking.ts";
import { crearAlmacenTema } from "../agent/topic-filter.ts";
import { crearFiltroTema } from "../agent/topic-filter.ts";
import { crearDecidirTema } from "../agent/topic-filter.ts";
import { crearClienteAcceso } from "../clients/access.ts";
import { crearClienteIdentidad } from "../clients/identity.ts";
import { crearRegistroRiesgo } from "../payments/risk.ts";
import { crearClientePerfil } from "../clients/profile.ts";
import { crearEmbebedorLocal } from "../agent/clean-response.ts";
import { crearRegistro } from "./registry.ts";
import { crearRegistroCentral } from "./central.ts";
import { raizRepo } from "./config.ts";
import { crearTranscriptor } from "../agent/stt.ts";

export * from "../gateway/gateway.ts";

/** Arranca el proceso: base + seed, gateway, servidor HTTP y apagado ordenado. */
async function main(): Promise<void> {
  const sec = cargarSecretos();
  const cfg = cargarConfig(sec);
  const apps = cargarApps(cfg.appsDir);
  const registro = cargarRegistro(cfg.ramas);
  await Deno.mkdir(dirname(cfg.db), { recursive: true });
  const db = sqliteDatabase(cfg.db);
  const wa = crearWhatsapp({ db, cfg: cfgDePlugin(apps, sec, cfg.appGenerica) });
  await wa.seed();
  // EL ACORTADOR DE ENLACES: la URL corta que se manda al cliente (el enlace directo de la pasarela no sale nunca).
  const acortador = await crearAcortador({ db, basePublica: cfg.urlBase });
  // EL CDN: los archivos que publica el bot (la página que resuelve los enlaces cortos).
  const cdn = crearCdn({ db, carpeta: cfg.cdnCarpeta, prefijo: cfg.cdnPrefijo });
  const enviar = crearEnviador(cfg.version, (iphone) => tokenPara(sec, iphone));
  const cortesia = crearEnviador(cfg.version, (iphone) => tokenPara(sec, iphone), { intentos: 1, msEntreEnvios: 0 });
  const cola = crearCola(cfg.concurrencia);
  const crm = crearClienteCrm(cfg);
  const errores = crearColaErrores(cfg.archivoErrores);
  const otp = crearAlmacenOtp(cfg.archivoOtp);
  const pendientes = crearPendientes(cfg.archivoPendientes);
  const clientes = crearAlmacenClientes(cfg.archivoClientes);
  const bot = crearBotDsh(cfg, registro.charla.modelo);
  const intentos = crearRegistroIntentos(cfg.archivoIntentos);
  const riesgo = crearRegistroRiesgo(cfg.archivoRiesgo);
  const seguimiento = crearSeguimiento(cfg.archivoSeguimiento);
  // EL CLASIFICADOR LOCAL (el de la máquina): va antes que el modelo en la ELECCIÓN DE RAMA (tarea `enrutador`).
  const clasificador = registro.clasificacion.localActivo
    ? crearClasificadorLocal({
      url: registro.clasificacion.localUrl,
      timeoutMs: registro.clasificacion.localTimeoutMs,
    })
    : null;
  // EL EMBEBEDOR LOCAL (bge-m3 multilingüe): el filtro de tema decide por significado (sin listas de frases) y
  // la fuga de prompt se detecta comparando la respuesta con las reglas del prompt.
  const embebedor = registro.clasificacion.localActivo ? crearEmbebedorLocal(registro.clasificacion.localUrl) : null;
  const lanzador = crearLanzador(cfg);
  // EL FILTRO DE TEMA: avisa (una sola oración) de lo que no va con la app y, al tercer aviso, calla dos
  // horas. El contador y la penalización quedan guardados (por usuario y por app).
  const tema = registro.tema.activa
    ? crearFiltroTema({
      ajustes: registro.tema,
      almacen: crearAlmacenTema(cfg.archivoTema),
      embebedor,
      decidir: crearDecidirTema(lanzador, {
        modelo: registro.clasificacion.pila || registro.clasificacion.modelo,
        perfil: registro.clasificacion.perfil,
        timeoutMs: registro.tema.timeoutMs,
      }),
    })
    : null;
  // LA IDENTIDAD (el mapa usuario↔apps y el nombre), EL ACCESO POR ENLACE y EL PERFIL EMBEBIDO (el embebedor de usuarios del CRM).
  const identidad = crearClienteIdentidad(crm);
  const acceso = crearClienteAcceso(crm);
  const perfil = crearClientePerfil(crm);
  const enrutador = crearEnrutador({
    cfg,
    registro,
    lanzador,
    // El clasificador local (el servicio HTTP de la máquina): va antes que el modelo.
    clasificador: clasificador ?? undefined,
    crm,
    errores,
    otp,
    pendientes,
    clientes,
    roles: crearResolvedorRoles(cfg.roots, crm),
    intentos,
    riesgo,
    seguimiento,
    acortador,
    tema,
    acceso,
    identidad,
  });
  // LA TABLA DE ASIGNACIÓN: qué número atiende qué app. Se cambia EN CALIENTE (sin reiniciar) y un número sin app
  // asignada lo atiende el asistente genérico (la personalidad de «Jeff»).
  // EL REGISTRO GENERAL (el del meta repo `muestralo-full`): de SOLO LECTURA y detrás de un flag apagado por
  // defecto. Con el flag apagado no se abre y el bot se comporta EXACTAMENTE igual que antes.
  const registroGeneral = crearRegistro({ ruta: cfg.registroDb, activo: cfg.registroActivo });
  // EL REGISTRO CENTRAL DEL BUS: las conversaciones, en la base de SU app (`apps/<slug>/db/<slug>.sqlite`; la
  // del perfil para `inbox`). Está APAGADO por defecto (WA_BUS_REGISTRO=0): apagado, el bot no abre ninguna base
  // del sistema central y se comporta EXACTAMENTE igual que antes.
  const central = crearRegistroCentral({ activo: cfg.busRegistro, raiz: raizRepo() });
  const asignacion = crearAsignacion({
    wa,
    apps,
    appGenerica: cfg.appGenerica,
    // El teléfono visible y el nombre verificado del número (si Meta contesta; si no, se sigue sin ellos).
    consultarMeta: (iphone) => consultarNumeroMeta(cfg.version, (i) => tokenPara(sec, i), iphone),
    registro: registroGeneral,
  });
  // El subidor de medios: sube el QR del cobro a Meta (WhatsApp no acepta el archivo en el mensaje).
  const gw = crearGateway({
    cfg,
    wa,
    apps,
    enviar,
    cortesia,
    bot,
    cola,
    enrutador,
    otp,
    errores,
    registro,
    intentos,
    subirMedio: crearSubidorMedio(cfg.version, (iphone) => tokenPara(sec, iphone)),
    // LA NOTA DE VOZ: se descarga de Meta y se transcribe con el STT COMPARTIDO y gratis (Groq Whisper).
    stt: crearTranscriptor(cfg),
    descargarMedio: crearDescargadorMedio(cfg.version, (iphone) => tokenPara(sec, iphone)),
    acortador,
    cdn,
    identidad,
    perfil,
    // EL DETECTOR DEL IDIOMA (lo dice el modelo): la respuesta sale en el idioma del cliente.
    idioma: crearDetectorIdioma(lanzador, {
      modelo: registro.clasificacion.pila || registro.clasificacion.modelo,
      perfil: registro.clasificacion.perfil,
      timeoutMs: Math.min(registro.clasificacion.timeoutMs, 30_000),
    }),
    riesgo,
    asignacion,
    registroGeneral,
    central,
    // EL EMBEBEDOR LOCAL (bge-m3 del clasificador): la fuga de prompt se detecta por significado, en cualquier idioma.
    embebedor,
  });
  // Seguimiento de tiquetes y cobros: cada cambio de estado se avisa al cliente (con la ventana de 24 h
  // abierta; fuera de ella, la plantilla de la app, y si no la hay, el aviso queda en cola).
  if (cfg.seguimientoMs > 0 && crm.hay) {
    setInterval(() => {
      revisarSeguimiento(seguimiento, crm, (t, texto, opciones) => gw.avisar(t.telefono, t.iapp, texto, opciones)).catch((e) => logError("seguimiento", e));
    }, cfg.seguimientoMs);
  }
  globalThis.addEventListener("unhandledrejection", (ev) => {
    ev.preventDefault();
    logError("promesa_sin_atender", ev.reason);
  });
  const numeros = await wa.numeros();
  const asignadas = await asignacion.listar();
  // EL APP.YML NO PISA LA ASIGNACIÓN CALIENTE: si dicen cosas distintas, se dice en el log (para que no confunda).
  for (const a of apps) {
    for (const t of a.telefonos) {
      const fila = asignadas.find((n) => n.iphone === t);
      if (fila?.app && fila.app !== a.slug) {
        log("asignacion_caliente_manda", { iphone: t, appyml: a.slug, app: fila.app });
      }
    }
  }
  log("arranque", {
    version: VERSION,
    puerto: cfg.puerto,
    db: cfg.db,
    apps: apps.map((a) => a.slug),
    numeros: numeros.map((n) => `${n.iphone}→${n.app || "(sin app)"}`),
    appYaml: apps.filter((a) => a.telefonos.length).map((a) => `${a.slug}:${a.telefonos.join(",")}`),
    asignacion: asignadas.map((n) => `${n.iphone}→${n.app ?? "(sin app)"}⇒${n.appEfectiva ?? "(nadie)"}`),
    appGenerica: asignacion.generica,
    registroGeneral: registroGeneral.activo ? (registroGeneral.disponible ? "activo" : "activo (sin base legible)") : "apagado",
    registroCentral: central.activo ? "activo" : "apagado",
    firma: !!cfg.appSecret,
    autorespuesta: cfg.autorespuesta,
    ramas: registro.ramas.map((r) => `${r.id}:${r.modelo}`),
    crm: cfg.crmApi || "sin api (cola local de errores)",
    urlBase: acortador.base() || "(sin base: se deduce del host del tunel)",
    archivoEnv: cfg.envFile || "(ninguno)",
  });
  const servidor = Deno.serve({ port: cfg.puerto, hostname: cfg.host, onListen: () => log("escuchando", { host: cfg.host, puerto: cfg.puerto }) }, async (req) => {
    try {
      return await gw.fetch(req);
    } catch (e) {
      logError("http", e, { ruta: new URL(req.url).pathname });
      return new Response("Error", { status: 500 });
    }
  });
  const apagar = async () => {
    log("apagando", { cola: cola.estado() });
    await servidor.shutdown();
    await cola.drenar(30_000);
    registroGeneral.cerrar();
    await db.destroy();
    Deno.exit(0);
  };
  Deno.addSignalListener("SIGINT", apagar);
  if (Deno.build.os !== "windows") Deno.addSignalListener("SIGTERM", apagar);
}

if (import.meta.main) await main();
