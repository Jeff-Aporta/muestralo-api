#!/usr/bin/env -S deno run -A
/**
 * invariants.ts — el INSPECTOR del catálogo de invariantes de `muestralo-api`: mira los casos base de inconsistencia
 * contra la base desplegada y dice cuáles están OK y cuáles están ROTOS (con su detalle y su evidencia).
 *
 * El INSPECTOR no repara: solo observa y reporta. La única excepción es el caso marcado «reportar y marcar», que
 * solo toca un campo DERIVADO (`avance` de la fila del error): nunca un saldo, una numeración ni un historial.
 * Marcar es opt-in (`--marcar`), exige trabajar sobre la base real (`--sin-copia`) y NUNCA se hace solo.
 *
 * El mecanismo PERIÓDICO (cada cuánto se comprueba, la reconfirmación a 1 min y a 2 min, el reporte al sistema de
 * errores y el despertar del admin) NO es de este script: lo construye el sistema de salud del kit ISWC (contexto
 * `consistencia`), que corre la suite de `agents/salud/muestralo-api.json`. Este script es el COMANDO de esa suite:
 * sale con código 0 si el caso está sano y con código 1 si está roto (el runner de salud reconfirma y luego reporta).
 *
 * Uso:
 *   deno run -A agents/scripts/invariants.ts --todos
 *   deno run -A agents/scripts/invariants.ts --caso error-cola-abierta --sqlite /ruta/app.sqlite
 *
 * De dónde salen los datos:
 *   - la base: la de la app (`MUESTRALO_APP_DIR`/`--app-dir` → `root/db/app.sqlite`; o `--sqlite`).
 *   - el API: la URL de la app (`--base`; por defecto, `http://127.0.0.1:<puerto>` del `app.json`).
 *   - el servicio: la unidad systemd (`--servicio`; por defecto, `muestralo-api@<prefijo>.service`).
 *
 * La base de datos se abre de SOLO LECTURA y sobre una COPIA (salvo `--sin-copia`): el inspector no toca producción.
 */
import { DatabaseSync } from "node:sqlite";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { signJwt } from "@Jeff-Aporta/DER/src/03-plugins/common/crypto.ts";
import { TRANSICIONES_PAGO } from "@Jeff-Aporta/DER/src/03-plugins/05-operacion-y-pagos/pag-pagos/schemas.ts";
import {
  declaredEntities,
  declaredPlugins,
  entityWithoutTable,
  expiredTokenAccepted,
  healthApi,
  illegalPaymentTransition,
  openErrorQueue,
  permissionOutsideCatalog,
  pluginRegisteredNotLoaded,
  slowOperation,
  staleReplica,
} from "../../src/invariants/index.ts";
import type {
  DeployedTable,
  PaymentTransitions,
  RowAction,
  RowError,
  RowMatrix,
  RowPaymentEvent,
  RowTicket,
} from "../../src/invariants/index.ts";
import { appFolder, loadApp, readSecrets, rootPaths, searchSecret, secretsPath, sqlitePath } from "../../src/config.ts";
import type { DeclaredAssembly } from "../../src/invariants/index.ts";
import type { AppLoaded } from "../../src/schemas.ts";
import type { CasoInvariante, ContextoInspector, ResultadoCaso, VeredictoCaso } from "./schemas.ts";

/** La acción segura de cada caso (lo que se puede hacer cuando se rompe). */
const ACCION = "reportar";

/** El caso que además marca un campo derivado (el `avance` del error: nunca su estado ni su cierre). */
const ACCION_MARCA = "reportar y marcar";

/** La ruta de la suite (la que dice la CLI o la de por defecto): de ahí sale el admin de destino. */
const SUITE_POR_DEFECTO = "agents/salud/muestralo-api.json";

/** Opción de la CLI (`--clave valor` o `--clave`). */
function opcion(nombre: string): string | undefined {
  const i = Deno.args.indexOf(`--${nombre}`);
  if (i < 0) return undefined;
  const valor = Deno.args[i + 1];
  if (valor === undefined || valor.startsWith("--")) return "";
  return valor;
}

/** ¿Está el flag puesto? */
function puesto(nombre: string): boolean {
  return Deno.args.includes(`--${nombre}`);
}

/** El texto de un valor (o `null` si no es texto). */
function texto(valor: unknown): string | null {
  return typeof valor === "string" ? valor : null;
}

/** El número de un valor (0 si no es número). */
function numero(valor: unknown): number {
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
}

/** Las filas de una consulta (como registros sin tipo: lo que sale de la base se estrecha en cada uso). */
function filas(db: DatabaseSync, sql: string): Record<string, unknown>[] {
  const salida: Record<string, unknown>[] = [];
  for (const fila of db.prepare(sql).all()) {
    const registro: Record<string, unknown> = {};
    for (const [clave, valor] of Object.entries(fila)) registro[clave] = valor;
    salida.push(registro);
  }
  return salida;
}

/** El texto de una clave de un JSON (o "" si no está o no es texto). */
function textoDe(documento: unknown, clave: string): string {
  if (typeof documento !== "object" || documento === null || Array.isArray(documento)) return "";
  for (const [nombre, valor] of Object.entries(documento)) {
    if (nombre !== clave) continue;
    if (typeof valor === "string") return valor;
  }
  return "";
}

/** ¿Existe la tabla en esta base? */
function existeTabla(db: DatabaseSync, tabla: string): boolean {
  const fila = db.prepare("select name from sqlite_master where type='table' and name = ?").get(tabla);
  return Boolean(fila);
}

/** Las tablas que hay en la base, con sus columnas. */
function tablasDeployed(db: DatabaseSync): DeployedTable[] {
  const out: DeployedTable[] = [];
  for (const fila of filas(db, "select name from sqlite_master where type='table' and name not like 'sqlite_%'")) {
    const tabla = String(fila["name"]);
    const columnas = filas(db, `pragma table_info("${tabla}")`).map((columna) => String(columna["name"]));
    out.push({ tabla, columnas });
  }
  return out;
}

/** La respuesta HTTP de una URL (o `null` si no se pudo llamar). */
async function probeHttp(url: string, cabeceras: Record<string, string> = {}): Promise<number | null> {
  try {
    const control = new AbortController();
    const reloj = setTimeout(() => control.abort(), 10_000);
    const res = await fetch(url, { headers: cabeceras, signal: control.signal });
    clearTimeout(reloj);
    return res.status;
  } catch {
    return null;
  }
}

/** El JSON de una URL (o `null` si no se pudo llamar o no es JSON). */
async function probeJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const control = new AbortController();
    const reloj = setTimeout(() => control.abort(), 10_000);
    const res = await fetch(url, { signal: control.signal });
    clearTimeout(reloj);
    if (!res.ok) return null;
    const cuerpo: unknown = await res.json();
    if (typeof cuerpo !== "object" || cuerpo === null || Array.isArray(cuerpo)) return null;
    return { ...cuerpo };
  } catch {
    return null;
  }
}

/** El estado del servicio systemd (`active`, `inactive`…; "" si no hay systemd o no se puede leer). */
function serviceState(unidad: string): string {
  if (!unidad) return "";
  try {
    const res = spawnSync("systemctl", ["is-active", unidad], { encoding: "utf8" });
    if (res.error) return "";
    return (res.stdout ?? "").trim();
  } catch {
    return "";
  }
}

/** La sesión viva más antigua de la base (la que sirve para el sondeo del token). */
function liveSession(db: DatabaseSync): { jti: string; iusuario: string } | null {
  if (!existeTabla(db, "id_sesiones")) return null;
  const fila = filas(
    db,
    "select jti, iusuario from id_sesiones where (brevocado is null or brevocado = 0) and iusuario is not null limit 1",
  )[0];
  if (!fila) return null;
  return { jti: String(fila["jti"]), iusuario: String(fila["iusuario"]) };
}

/** El ensamblado declarado: los transversales y los plugins de la app (si la hay). */
function assemblyOf(app: AppLoaded | null): DeclaredAssembly {
  if (!app) return {};
  const transversales = app.extension.transversales ?? [];
  const pluginsApp = app.extension.plugins ?? [];
  return { transversales, pluginsApp };
}

// ===================================================================================== los casos base

/** `salud-api`: el API contesta 200 en `/api/salud` y el servicio está `active`. */
const saludApi: CasoInvariante = {
  caso: "salud-api",
  descripcion: "El API contesta 200 en /api/salud y su servicio está activo",
  accion: ACCION,
  tablas: [],
  comprobar: async (ctx) => {
    const estado = await probeHttp(`${ctx.base}/api/salud`);
    if (estado === null) {
      return { violaciones: healthApi({ http: 0, servicio: "active" }), evaluable: true, detalle: "el API no contesta" };
    }
    const servicio = serviceState(ctx.servicio);
    const violaciones = healthApi({ http: estado, servicio: servicio || "active" });
    const detalle = servicio ? `http ${estado} · servicio ${servicio}` : `http ${estado} · servicio desconocido`;
    return { violaciones, evaluable: true, detalle };
  },
};

/** `plugin-registrado-pero-no-cargado`: todo plugin declarado está en la lista de los montados. */
const pluginRegistrado: CasoInvariante = {
  caso: "plugin-registrado-pero-no-cargado",
  descripcion: "Todo plugin que declara el ensamblado está montado en el API",
  accion: ACCION,
  tablas: [],
  comprobar: async (ctx) => {
    const info = await probeJson(`${ctx.base}/api/info`);
    if (!info) return { violaciones: [], evaluable: false, detalle: "el API no contestó a /api/info" };
    const cargados = Array.isArray(info["plugins"]) ? info["plugins"] : [];
    const declarados = declaredPlugins(assemblyOf(ctx.app));
    const violations = pluginRegisteredNotLoaded(declarados, cargados.map((clave) => ({ clave: String(clave) })));
    return { violaciones: violations, evaluable: true, detalle: `${declarados.length} declarados · ${cargados.length} montados` };
  },
};

/** `entidad-sin-tabla`: toda entidad declarada tiene su tabla en la base desplegada. */
const entidadSinTabla: CasoInvariante = {
  caso: "entidad-sin-tabla",
  descripcion: "Toda entidad que declara el ensamblado tiene su tabla en la base desplegada",
  accion: ACCION,
  tablas: [],
  comprobar: (ctx) => {
    const declaradas = declaredEntities(assemblyOf(ctx.app));
    const reales = tablasDeployed(ctx.db);
    const violaciones = entityWithoutTable(declaradas, reales);
    return { violaciones, evaluable: true, detalle: `${declaradas.length} entidades declaradas · ${reales.length} tablas` };
  },
};

/** `replica-desfasada`: la tabla desplegada tiene las columnas que declara el ensamblado. */
const replicaDesfasada: CasoInvariante = {
  caso: "replica-desfasada",
  descripcion: "La tabla desplegada tiene las columnas que declara el ensamblado (la réplica no está desfasada)",
  accion: ACCION,
  tablas: [],
  comprobar: (ctx) => {
    const declaradas = declaredEntities(assemblyOf(ctx.app));
    const reales = tablasDeployed(ctx.db);
    const violaciones = staleReplica(declaradas, reales);
    return { violaciones, evaluable: true, detalle: `${declaradas.length} entidades declaradas · ${reales.length} tablas` };
  },
};

/** `operacion-lenta`: una operación abierta pasó de su presupuesto declarado (el SLA de su paso). */
const operacionLenta: CasoInvariante = {
  caso: "operacion-lenta",
  descripcion: "Ninguna operación abierta ha pasado de su SLA (el presupuesto declarado de su paso)",
  accion: ACCION,
  tablas: [["ops_tks"]],
  comprobar: (ctx) => {
    const columnas = filas(ctx.db, `pragma table_info("ops_tks")`).map((columna) => String(columna["name"]));
    if (!columnas.includes("fhsla")) {
      return { violaciones: [], evaluable: false, detalle: "no evaluable (la tabla no declara el SLA: no hay presupuesto que mirar)" };
    }
    const pedir = columnas.includes("paso") ? "id, titulo, estado, paso, fhsla, bfinalizado" : "id, titulo, estado, fhsla, bfinalizado";
    const crudas = filas(ctx.db, `select ${pedir} from ops_tks`);
    const tks: RowTicket[] = crudas.map((fila) => ({
      id: String(fila["id"]),
      titulo: texto(fila["titulo"]),
      estado: String(fila["estado"] ?? ""),
      paso: texto(fila["paso"]),
      fhsla: texto(fila["fhsla"]),
      bfinalizado: numero(fila["bfinalizado"]),
    }));
    const violaciones = slowOperation(tks, ctx.ahoraIso);
    return { violaciones, evaluable: true, detalle: `${tks.length} operación(es) mirada(s)` };
  },
};

/** `error-cola-abierta`: un error de la bandeja lleva más de una hora sin que nadie lo atienda. */
const errorColaAbierta: CasoInvariante = {
  caso: "error-cola-abierta",
  descripcion: "Ningún error de la bandeja lleva más de una hora sin que nadie lo atienda",
  accion: ACCION_MARCA,
  tablas: [["ops_errores"]],
  comprobar: (ctx) => {
    const crudas = filas(
      ctx.db,
      "select ierror, titulo, estado, huella, fhcre, repeticiones from ops_errores where estado in ('recibiendo','pendiente','en_proceso')",
    );
    const errores: RowError[] = crudas.map((fila) => ({
      ierror: numero(fila["ierror"]),
      titulo: texto(fila["titulo"]),
      estado: texto(fila["estado"]),
      huella: texto(fila["huella"]),
      fhcre: texto(fila["fhcre"]),
      repeticiones: numero(fila["repeticiones"]),
    }));
    const violaciones = openErrorQueue(errores, ctx.ahoraIso, 60);
    return { violaciones, evaluable: true, detalle: `${errores.length} error(es) pendiente(s)` };
  },
};

/** `token-de-sesion-vencido-aceptado`: una petición con un token VENCIDO no puede devolver 200. */
const tokenVencido: CasoInvariante = {
  caso: "token-de-sesion-vencido-aceptado",
  descripcion: "Una petición con un token de sesión vencido devuelve 401 (no 200)",
  accion: ACCION,
  tablas: [["id_sesiones"]],
  comprobar: async (ctx) => {
    const url = `${ctx.base}/api/catalogo/sistemas`;
    const secreto = searchSecret("JWT_SECRET", ctx.env, ctx.secrets, "jwt_secret");
    if (!secreto) return { violaciones: [], evaluable: false, detalle: "sin JWT_SECRET: no se puede firmar el sondeo" };
    const sesion = liveSession(ctx.db);
    if (!sesion) return { violaciones: [], evaluable: false, detalle: "no hay sesiones en la base: no se puede sondear" };
    const issuer = `muestralo-${ctx.app?.config.prefijo ?? "base"}`;
    const ahora = Math.floor(ctx.ahoraMs / 1000);
    const claims = { sub: sesion.iusuario, jti: sesion.jti, iss: issuer };
    const fresco = await signJwt({ ...claims, iat: ahora, exp: ahora + 3600 }, secreto);
    const vencido = await signJwt({ ...claims, iat: ahora - 7200, exp: ahora - 3600 }, secreto);
    const control = await probeHttp(url, { authorization: `Bearer ${fresco}` });
    if (control === null) return { violaciones: [], evaluable: false, detalle: "el API no contestar" };
    if (control === 401) {
      return { violaciones: [], evaluable: false, detalle: "el token de control tampoco vale: no se puede concluir" };
    }
    const estado = await probeHttp(url, { authorization: `Bearer ${vencido}` });
    if (estado === null) return { violaciones: [], evaluable: false, detalle: "el API no contestar" };
    const violaciones = expiredTokenAccepted({ url, estado });
    return { violaciones, evaluable: true, detalle: `control http ${control} · vencido http ${estado}` };
  },
};

/** `permiso-fuera-de-catalogo`: toda clave que usa la matriz está en el catálogo de acciones. */
const permisoFueraCatalogo: CasoInvariante = {
  caso: "permiso-fuera-de-catalogo",
  descripcion: "Ninguna celda de la matriz usa una clave que no esté en el catálogo de acciones",
  accion: ACCION,
  tablas: [["id_matriz"], ["id_acciones"]],
  comprobar: (ctx) => {
    const celdas: RowMatrix[] = filas(ctx.db, "select irol, clave from id_matriz").map((fila) => ({
      irol: String(fila["irol"] ?? ""),
      clave: String(fila["clave"] ?? ""),
    }));
    const acciones: RowAction[] = filas(ctx.db, "select clave from id_acciones").map((fila) => ({
      clave: String(fila["clave"] ?? ""),
    }));
    const violaciones = permissionOutsideCatalog(celdas, acciones);
    return { violaciones, evaluable: true, detalle: `${celdas.length} celda(s) · ${acciones.length} acción(es)` };
  },
};

/** `pago-transicion-ilegal`: todo cambio de estado de un pago está en la tabla canónica. */
const pagoTransicionIlegal: CasoInvariante = {
  caso: "pago-transicion-ilegal",
  descripcion: "Todo cambio de estado de un pago está en la tabla canónica de transiciones",
  accion: ACCION,
  tablas: [["pag_eventos"]],
  comprobar: (ctx) => {
    const crudas = filas(ctx.db, "select estadoAnterior, estado from pag_eventos");
    const eventos: RowPaymentEvent[] = crudas.map((fila) => ({
      estadoAnterior: texto(fila["estadoAnterior"]),
      estado: String(fila["estado"] ?? ""),
    }));
    const transiciones: PaymentTransitions = TRANSICIONES_PAGO;
    const violaciones = illegalPaymentTransition(eventos, transiciones);
    return { violaciones, evaluable: true, detalle: `${eventos.length} evento(s) de pago` };
  },
};

/** El catálogo de casos base de `muestralo-api`. */
export const CASOS: CasoInvariante[] = [
  saludApi,
  pluginRegistrado,
  entidadSinTabla,
  replicaDesfasada,
  operacionLenta,
  errorColaAbierta,
  tokenVencido,
  permisoFueraCatalogo,
  pagoTransicionIlegal,
];

/** El caso del catálogo por su nombre (o `null` si no existe). */
export function casoPorNombre(caso: string): CasoInvariante | null {
  return CASOS.find((definicion) => definicion.caso === caso) ?? null;
}

/** Comprueba un caso y devuelve su veredicto. */
export async function comprobarCaso(caso: string, ctx: ContextoInspector): Promise<VeredictoCaso> {
  const definicion = casoPorNombre(caso);
  const inicio = Date.now();
  if (!definicion) {
    return { caso, ok: false, evaluable: false, detalle: `caso desconocido: ${caso}`, violaciones: [], duracionMs: 0 };
  }
  const faltan: string[] = [];
  for (const candidatas of definicion.tablas) {
    if (!candidatas.some((tabla) => existeTabla(ctx.db, tabla))) faltan.push(candidatas.join(" | "));
  }
  if (faltan.length) {
    return {
      caso,
      ok: true,
      evaluable: false,
      detalle: `no evaluable (sin ${faltan.join(", ")})`,
      violaciones: [],
      duracionMs: Date.now() - inicio,
    };
  }
  let resultado: ResultadoCaso;
  try {
    resultado = await definicion.comprobar(ctx);
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : String(error);
    return { caso, ok: false, evaluable: false, detalle: `no evaluable (${mensaje})`, violaciones: [], duracionMs: Date.now() - inicio };
  }
  const violaciones = resultado.violaciones;
  const detalle = resultado.detalle ?? (violaciones.length ? `${violaciones.length} violación(es)` : "sin violaciones");
  return {
    caso,
    ok: resultado.evaluable && violaciones.length === 0,
    evaluable: resultado.evaluable,
    detalle,
    violaciones,
    duracionMs: Date.now() - inicio,
  };
}

/** Marca los campos DERIVADOS de los casos «reportar y marcar» (aquí: el `avance` del error). */
export function marcar(ctx: ContextoInspector, veredictos: VeredictoCaso[]): number {
  let marcados = 0;
  for (const veredicto of veredictos) {
    if (veredicto.ok || !veredicto.evaluable) continue;
    if (veredicto.caso !== "error-cola-abierta") continue;
    for (const violacion of veredicto.violaciones) {
      const ierror = violacion.objeto.replace("error ", "");
      const cambio = ctx.db.prepare("update ops_errores set avance = ? where ierror = ?").run(
        `detectado por la invariante error-cola-abierta (${ctx.ahoraIso})`,
        Number(ierror),
      );
      marcados += Number(cambio.changes ?? 0);
    }
  }
  return marcados;
}

/** El admin de la suite (lo declara la suite de la API: el destino del reporte). */
export function adminDe(rutaSuite: string): string {
  try {
    const crudo: unknown = JSON.parse(Deno.readTextFileSync(rutaSuite));
    return textoDe(crudo, "admin");
  } catch {
    return "";
  }
}

/** La ruta de la suite (la que dice la CLI o la de por defecto). */
function rutaSuite(): string {
  return opcion("suite") ?? SUITE_POR_DEFECTO;
}

/**
 * Imprime el veredicto de un caso.
 *
 * Lo que sale por stdout es ESTABLE (sin tiempos): ese texto es el que el runner mete en el reporte al sistema de
 * errores, y el sistema deduplica los errores por huella: si el texto cambiara en cada vuelta, la misma invariante
 * rota generaría un error nuevo cada vez. Los tiempos van en el `--json` (y en la salida de error).
 */
function imprime(veredicto: VeredictoCaso, admin: string): void {
  const marca = !veredicto.evaluable ? "N/A " : veredicto.ok ? "OK  " : "ROTO";
  console.log(`  ${marca}  ${veredicto.caso.padEnd(34)} ${veredicto.detalle}`);
  for (const violacion of veredicto.violaciones) {
    const destino = admin ? ` · admin: ${admin}` : "";
    console.log(`        · ${violacion.objeto}: ${violacion.detalle}${destino}`);
  }
}

/** La ayuda del inspector (qué mira y cómo se usa). */
function ayuda(): void {
  console.log(`[invariantes] el inspector del catálogo de invariantes de muestralo-api (${CASOS.length} casos base).

Uso:
  deno run -A agents/scripts/invariants.ts [opciones]

  --sqlite <ruta>   la base que se vigila (por defecto: la de la app)
  --app-dir <dir>   la carpeta de la app (de ahí salen la base y los secretos; por defecto, la de este repo)
  --base <url>      la URL del API (por defecto: http://127.0.0.1:<puerto> de la app)
  --servicio <u>    la unidad systemd del API (por defecto: muestralo-api@<prefijo>.service)
  --caso <nombre>   comprueba solo ese caso (se puede repetir)
  --todos           comprueba todos los casos (es lo de por defecto)
  --marcar          marca el campo derivado de los casos «reportar y marcar» (el avance del error)
  --sin-copia       trabaja sobre la base real (sin copiarla): solo con --marcar
  --json            imprime el veredicto en JSON
  --ayuda           esta ayuda

Salida: 0 si todo está sano · 1 si hay algún caso roto · 2 si no se puede comprobar.

Casos: ${CASOS.map((caso) => caso.caso).join(", ")}`);
}

/** El programa (la CLI del inspector). */
async function main(): Promise<number> {
  if (puesto("ayuda")) {
    ayuda();
    return 0;
  }
  const app = await loadAppSafe();
  const dir = appFolder() ?? Deno.cwd();
  const rutas = rootPaths(app?.config.root ?? "./root", app?.dir ?? dir);
  const rutaBase = opcion("sqlite") ?? (app ? sqlitePath(rutas, "app.sqlite") : join(dir, "root", "db", "app.sqlite"));
  if (!existsSync(rutaBase)) {
    console.error(`[invariantes] no está la base ${rutaBase}: pásala con --sqlite <ruta>`);
    return 2;
  }
  const marcados = puesto("marcar");
  const sinCopia = puesto("sin-copia");
  const temporal = sinCopia ? "" : mkdtempSync(join(tmpdir(), "invariantes-muestralo-"));
  const rutaViva = sinCopia ? rutaBase : join(temporal, "app.sqlite");
  if (!sinCopia) {
    copyFileSync(rutaBase, rutaViva);
    for (const sufijo of ["-wal", "-shm"]) {
      if (existsSync(`${rutaBase}${sufijo}`)) copyFileSync(`${rutaBase}${sufijo}`, `${rutaViva}${sufijo}`);
    }
  }
  const db = new DatabaseSync(rutaViva, { readOnly: !marcados });
  const ahoraMs = Date.now();
  const puerto = app?.config.puerto ?? 8431;
  const base = opcion("base") ?? Deno.env.get("MUESTRALO_BASE_URL") ?? `http://127.0.0.1:${puerto}`;
  const servicio = opcion("servicio") ?? `muestralo-api@${app?.config.prefijo ?? "base"}.service`;
  const secretos = await readSecrets(secretsPath(rutas));
  const ctx: ContextoInspector = {
    db,
    ahoraMs,
    ahoraIso: new Date(ahoraMs).toISOString(),
    base: base.replace(/\/$/, ""),
    servicio,
    app,
    secrets: secretos,
    env: { ...Deno.env.toObject() },
  };
  const admin = adminDe(rutaSuite());
  const pedidos = Deno.args.reduce((lista: string[], arg, i) => {
    if (arg !== "--caso") return lista;
    const valor = Deno.args[i + 1];
    return valor && !valor.startsWith("--") ? [...lista, valor] : lista;
  }, []);
  const chosen = pedidos.length ? CASOS.filter((caso) => pedidos.includes(caso.caso)) : CASOS;
  if (!chosen.length) {
    console.error(`[invariantes] ningún caso pedido (los del catálogo: ${CASOS.map((caso) => caso.caso).join(", ")})`);
    db.close();
    return 2;
  }
  const veredictos: VeredictoCaso[] = [];
  const inicio = Date.now();
  for (const caso of chosen) {
    const veredicto = await comprobarCaso(caso.caso, ctx);
    veredictos.push(veredicto);
    if (!puesto("json")) imprime(veredicto, admin);
  }
  const total = Date.now() - inicio;
  const rotos = veredictos.filter((veredicto) => veredicto.evaluable && !veredicto.ok).length;
  const sinEvaluar = veredictos.filter((veredicto) => !veredicto.evaluable).length;
  let marcadosHechos = 0;
  if (marcados) marcadosHechos = marcar(ctx, veredictos);
  db.close();
  if (temporal) rmSync(temporal, { recursive: true, force: true });
  if (puesto("json")) {
    console.log(JSON.stringify({ base: rutaBase, admin, veredictos, rotos, sinEvaluar, duracionMs: total }, null, 2));
  } else {
    console.log(`[invariantes] ${veredictos.length - rotos - sinEvaluar} OK · ${rotos} roto(s) · ${sinEvaluar} no evaluable(s)`);
    console.error(`[invariantes] ${total} ms en total`);
    if (marcadosHechos) console.log(`[invariantes] ${marcadosHechos} campo(s) derivado(s) marcado(s)`);
  }
  return rotos > 0 ? 1 : 0;
}

/** La app que se sirve (o `null` si este API va en modo base: no hay `app.json`). */
async function loadAppSafe(): Promise<AppLoaded | null> {
  const dir = appFolder() ?? Deno.cwd();
  try {
    const info = await Deno.stat(join(dir, "app.json"));
    if (!info.isFile) return null;
  } catch {
    return null;
  }
  return loadApp(dir);
}

if (import.meta.main) {
  Deno.exit(await main());
}
