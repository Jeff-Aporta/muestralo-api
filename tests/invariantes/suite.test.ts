/**
 * suite.test.ts — la SUITE de consistencia de `muestralo-api` (`agents/salud/muestralo-api.json`): el contrato que
 * el runner del kit ISWC consume (contexto `consistencia`).
 *
 * Lo que se comprueba (el QUÉ, no el CÓMO):
 *
 * - La suite declara UN caso por cada caso base del catálogo de invariantes de `muestralo-api`, con su comando, su
 *   intervalo (30 min) y su temporizador de reconfirmación (1 min y 2 min).
 * - La suite declara el ADMIN de destino (a quién se avisa cuando un caso se confirma) y de qué app es.
 * - El PROTOCOLO con el reloj inyectado: a t0 se detecta, antes de la holgura NO se reporta, al acabar la holgura se
 *   reporta UNA vez, y si el caso se resuelve antes no se reporta nada.
 * - La DEDUPLICACIÓN: dos vueltas del mismo caso roto dan el mismo reporte (la misma huella): el sistema de errores
 *   cuenta la repetición en vez de multiplicar las filas.
 * - El comando de la suite sale con código 1 si el caso está roto y con código 0 si está sano.
 */
import { assert, assertEquals, assertExists } from "@std/assert";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { abrirAlmacen } from "@Jeff-Aporta/wc-salud/fns/almacen.ts";
import { correrConsistencia } from "@Jeff-Aporta/wc-salud/fns/consistencia.ts";
import { ZSuiteConsistencia } from "@Jeff-Aporta/wc-salud/schemas.ts";
import type { TChequeo, TFallaConfirmada } from "@Jeff-Aporta/wc-salud/schemas.ts";
import { CASOS, adminDe } from "../../agents/scripts/invariants.ts";

// El motor SQLite lo pone el consumidor: el codigo compartido del kit no importa `node:sqlite`.
globalThis.__iswcAbrirSqlite = (rutaSqlite: string): DatabaseSync => new DatabaseSync(rutaSqlite);

/** La suite de `muestralo-api` (la que consume el runner de consistencia). */
const RUTA_SUITE = "agents/salud/muestralo-api.json";

/** La suite, validada por el esquema del sistema de salud del kit (si no valida, el runner no la corre). */
const SUITE = ZSuiteConsistencia.parse(JSON.parse(await Deno.readTextFile(RUTA_SUITE)));

/** Los campos que el esquema del sistema de salud (`ZSuiteConsistencia`) admite en un caso: ni uno más. */
const CAMPOS_PERMITIDOS = ["caso", "descripcion", "tipo", "comando", "endpoint", "funcion", "criterio", "intervaloMin", "timeoutMs", "reconfirmacion"];

/** La ruta del inspector (el comando de la suite). */
const INSPECTOR = "agents/scripts/invariants.ts";

/** El instante en que empieza la vuelta (el reloj del test). */
const T0 = Date.parse("2026-12-18T12:00:00.000Z");

/** El caso con el que se prueba el protocolo (uno de los del catálogo). */
const CASO_PROTOCOLO = "salud-api";

/** Una vuelta del runner con el reloj falseado: devuelve los momentos de cada intento y los reportes. */
async function vuelta(
  store: string,
  opciones: { fallaSiempre: boolean },
): Promise<{ momentos: number[]; reportes: TFallaConfirmada[]; resumen: { reportados: number } }> {
  const almacen = abrirAlmacen(store);
  let reloj = T0;
  const momentos: number[] = [];
  const reportes: TFallaConfirmada[] = [];
  const resumen = await correrConsistencia({
    definicion: SUITE,
    almacen,
    ejecutar: (chequeo: TChequeo) => {
      const esElCaso = chequeo.caso === CASO_PROTOCOLO;
      if (esElCaso) momentos.push(reloj - T0);
      if (!esElCaso) return { ok: true, detalle: "verde" };
      const falla = opciones.fallaSiempre || momentos.length === 1;
      return { ok: !falla, detalle: "roto" };
    },
    reportar: (falla: TFallaConfirmada) => {
      reportes.push(falla);
    },
    ahora: () => reloj,
    dormir: (ms: number) => {
      reloj += ms;
      return Promise.resolve();
    },
  });
  almacen.cerrar();
  return { momentos, reportes, resumen };
}

Deno.test("suite de muestralo-api: declara un caso por cada caso base del catálogo", () => {
  const delCatalogo = CASOS.map((caso) => caso.caso).sort();
  const deLaSuite = SUITE.checks.filter((check) => check.caso !== "api-salud" && check.caso !== "api-info" && check.caso !== "autonomia").map((check) => check.caso).sort();
  assertEquals(deLaSuite, delCatalogo);
  assertEquals(CASOS.length, 9);
});

Deno.test("suite de muestralo-api: cada caso base se comprueba con el inspector y con su reconfirmación de 1 min y 2 min", () => {
  for (const caso of CASOS) {
    const check = SUITE.checks.find((candidato) => candidato.caso === caso.caso);
    assert(check, `la suite no declara el caso ${caso.caso}`);
    assertEquals(check.tipo, "comando");
    assertEquals(check.comando, `deno run -A ${INSPECTOR} --caso ${caso.caso}`);
    assertEquals(check.intervaloMin, 30);
    assertEquals(check.timeoutMs, 60000);
    assertEquals(check.reconfirmacion?.cadaMin, 1);
    assertEquals(check.reconfirmacion?.holguraMin, 2);
    assert((check.descripcion?.length ?? 0) > 0);
    assert(check.criterio.length > 0);
  }
});

Deno.test("suite de muestralo-api: el admin de destino está declarado (a quién se avisa)", () => {
  assert(SUITE.admin.length > 0);
  assertEquals(SUITE.admin, "admin-muestralo-api");
  assertEquals(SUITE.app, "muestralo-api");
  assertEquals(SUITE.api, "muestralo-api");
  assertEquals(SUITE.intervaloMin, 30);
  assertEquals(adminDe(RUTA_SUITE), SUITE.admin);
});

Deno.test("suite de muestralo-api: el protocolo es detectar → reconfirmar a 1 min → reconfirmar a 2 min → reportar", () => {
  for (const check of SUITE.checks) {
    if (check.caso === "autonomia") continue;
    assertEquals(check.reconfirmacion?.cadaMin, 1, "la primera reconfirmación es a 1 min");
    assertEquals(check.reconfirmacion?.holguraMin, 2, "la segunda reconfirmación es a 2 min y ahí se reporta");
  }
  assertEquals(SUITE.intervaloMin, 30, "el chequeo periódico corre cada 30 min");
});

Deno.test("suite de muestralo-api: ningún caso declara campos que el esquema del sistema de salud no admita", () => {
  for (const check of SUITE.checks) {
    for (const campo of Object.keys(check)) {
      assert(CAMPOS_PERMITIDOS.includes(campo), `campo desconocido: ${campo}`);
    }
  }
});

Deno.test("protocolo: a t0 detecta, antes de la holgura no reporta y al acabar la holgura reporta UNA vez", async () => {
  const dir = mkdtempSync(join(tmpdir(), "salud-muestralo-"));
  try {
    const { momentos, reportes, resumen } = await vuelta(join(dir, "logs.sqlite"), { fallaSiempre: true });
    assertExists(momentos[0]);
    assertEquals(momentos[0], 0, "el primer intento es en t0");
    assertEquals(momentos[1], 60_000, "la primera reconfirmación es a t0+1 min");
    assertEquals(momentos[2], 120_000, "la segunda reconfirmación es a t0+2 min");
    assertEquals(reportes.length, 1, "se reporta UNA vez (no una por reconfirmación)");
    assertExists(reportes[0]);
    assertEquals(reportes[0].caso, CASO_PROTOCOLO);
    assertEquals(reportes[0].intentos, 3, "el reporte cuenta los tres intentos");
    assertEquals(reportes[0].admin, "admin-muestralo-api", "el reporte lleva el admin declarado por la suite");
    assertEquals(reportes[0].app, "muestralo-api");
    assertEquals(resumen.reportados, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

Deno.test("protocolo: si el caso se resuelve antes de la holgura, NO se reporta", async () => {
  const dir = mkdtempSync(join(tmpdir(), "salud-muestralo-"));
  try {
    const { reportes, resumen } = await vuelta(join(dir, "logs.sqlite"), { fallaSiempre: false });
    assertEquals(reportes.length, 0, "un caso que se resuelve no se reporta");
    assertEquals(resumen.reportados, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

Deno.test("deduplicación: dos vueltas del mismo caso roto dan el mismo reporte (la misma huella)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "salud-muestralo-"));
  try {
    const store = join(dir, "logs.sqlite");
    const primera = await vuelta(store, { fallaSiempre: true });
    const segunda = await vuelta(store, { fallaSiempre: true });
    assertEquals(primera.reportes.length, 1);
    assertEquals(segunda.reportes.length, 1);
    assertExists(primera.reportes[0]);
    assertExists(segunda.reportes[0]);
    assertEquals(segunda.reportes[0].caso, primera.reportes[0].caso);
    assertEquals(segunda.reportes[0].detalle, primera.reportes[0].detalle, "el mismo caso da el mismo reporte");
    assertEquals(segunda.reportes[0].criterio, primera.reportes[0].criterio);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

Deno.test("el comando de la suite sale con código 1 si el caso está roto y 0 si está sano", async () => {
  const dir = mkdtempSync(join(tmpdir(), "invariantes-muestralo-"));
  try {
    const ruta = join(dir, "app.sqlite");
    const db = new DatabaseSync(ruta);
    db.exec("CREATE TABLE ops_errores (ierror INTEGER PRIMARY KEY, titulo TEXT, estado TEXT, huella TEXT, fhcre TEXT, repeticiones INTEGER)");
    db.exec("INSERT INTO ops_errores VALUES (1, 'Fallo del servidor', 'pendiente', 'abc', '2026-12-18T08:00:00.000Z', 1)");
    db.close();
    const roto = await new Deno.Command(Deno.execPath(), {
      args: ["run", "-A", INSPECTOR, "--caso", "error-cola-abierta", "--sqlite", ruta],
    }).output();
    assertEquals(roto.code, 1, "un caso roto sale con código 1 (el runner lo reconfirma)");
    const texto = new TextDecoder().decode(roto.stdout);
    assert(texto.includes("ROTO"), "el inspector dice qué caso está roto");
    assert(texto.includes("error-cola-abierta"), "el inspector nombra el caso");
    const sano = new DatabaseSync(ruta);
    sano.exec("UPDATE ops_errores SET fhcre = '2999-01-01T00:00:00.000Z'");
    sano.close();
    const verde = await new Deno.Command(Deno.execPath(), {
      args: ["run", "-A", INSPECTOR, "--caso", "error-cola-abierta", "--sqlite", ruta],
    }).output();
    assertEquals(verde.code, 0, "un caso sano sale con código 0 (el runner no lo reconfirma)");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
