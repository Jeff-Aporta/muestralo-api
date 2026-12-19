#!/usr/bin/env -S deno run -A
/**
 * salud.ts — la CLI de la CONSISTENCIA de esta API (el contexto `consistencia` del sistema de pruebas del kit ISWC).
 *
 * Qué hace: corre la suite de `agents/salud/muestralo-api.json` (un caso por invariante), reconfirma los rojos y
 * reporta los confirmados al SISTEMA DE ERRORES de DER, que es lo que despierta al admin de ESTA API.
 *
 * El motor (el cooldown, la reconfirmación a 1 min y a 2 min, la deduplicación y el SQLite de logs) NO es de este
 * repo: es el del kit ISWC, consumido por CDN con el SHA pineado (`@Jeff-Aporta/wc-salud/`). Aquí solo se arranca.
 *
 * LA DIFERENCIA CON LA CLI DEL KIT (una línea): el reporte lleva `apporigin` (la app de la cabecera de la suite).
 * Sin él, el error entra en el sistema de errores SIN app y el sistema de atención no sabe a qué admin despertarle:
 * el reporte se queda muerto. Con él, el error va a `admin-muestralo-api` (el admin de esta API).
 *
 * Comandos:
 *   correr   [--suite <suite.json>] [--sqlite <logs.sqlite>] [--reportar <baseUrl>]
 *   estado   [--sqlite <logs.sqlite>]
 *   purgar   [--dias 30] [--sqlite <logs.sqlite>]
 *
 * Rutas: por defecto la suite es `agents/salud/muestralo-api.json` y el SQLite de logs `agents/salud/logs.sqlite`.
 */
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { abrirAlmacen } from "@Jeff-Aporta/wc-salud/fns/almacen.ts";
import { correrConsistencia } from "@Jeff-Aporta/wc-salud/fns/consistencia.ts";
import { ZSuiteConsistencia } from "@Jeff-Aporta/wc-salud/schemas.ts";
import type { TChequeo, TReportadorFalla, TResultadoChequeo } from "@Jeff-Aporta/wc-salud/schemas.ts";

// El motor SQLite lo pone el consumidor: el codigo compartido no importa `node:sqlite`.
globalThis.__iswcAbrirSqlite = (rutaSqlite: string): DatabaseSync => new DatabaseSync(rutaSqlite);

const RAIZ = Deno.cwd();

/** La suite de esta API (la que el runner consume). */
const SUITE_POR_DEFECTO = "agents/salud/muestralo-api.json";

/** El SQLite de logs de esta API (el histórico de las corridas y los cooldowns). */
const LOGS_POR_DEFECTO = "agents/salud/logs.sqlite";

/** Opción de la CLI (`--clave valor` o `--clave`). */
function opcion(nombre: string, porDefecto?: string): string | undefined {
  const i = Deno.args.indexOf(`--${nombre}`);
  if (i < 0) return porDefecto;
  const valor = Deno.args[i + 1];
  if (valor === undefined || valor.startsWith("--")) return "";
  return valor;
}

/** La ruta del SQLite de logs de la app. */
function rutaSqlite(): string {
  return opcion("sqlite") ?? Deno.env.get("SALUD_SQLITE") ?? join(RAIZ, LOGS_POR_DEFECTO);
}

/** La ruta de la suite de consistencia de la app. */
function rutaSuite(): string {
  return opcion("suite") ?? join(RAIZ, SUITE_POR_DEFECTO);
}

/** Ejecuta un comando y devuelve si salió bien. */
function correrComando(comando: string, timeoutMs: number): Promise<{ ok: boolean; detalle: string }> {
  const partes = comando.split(" ").filter(Boolean);
  const ejecutable = partes[0] ?? "";
  const args = partes.slice(1);
  if (!ejecutable) return Promise.resolve({ ok: false, detalle: "comando vacio" });
  return new Promise((resolver) => {
    const hijo = spawn(ejecutable, args, { cwd: RAIZ });
    let salida = "";
    hijo.stdout.on("data", (d: Uint8Array) => salida += new TextDecoder().decode(d));
    hijo.stderr.on("data", (d: Uint8Array) => salida += new TextDecoder().decode(d));
    const reloj = setTimeout(() => hijo.kill(), timeoutMs);
    hijo.on("close", (code: number | null) => {
      clearTimeout(reloj);
      resolver({ ok: code === 0, detalle: `rc=${code ?? -1} ${salida.trim().slice(0, 800)}`.trim() });
    });
  });
}

/** Comprueba un endpoint (una llamada HTTP a la API viva). */
async function correrEndpoint(url: string, timeoutMs: number): Promise<{ ok: boolean; detalle: string }> {
  try {
    const control = new AbortController();
    const reloj = setTimeout(() => control.abort(), timeoutMs);
    const res = await fetch(url, { signal: control.signal });
    clearTimeout(reloj);
    return { ok: res.ok, detalle: `http=${res.status}` };
  } catch (e) {
    return { ok: false, detalle: e instanceof Error ? e.message : String(e) };
  }
}

/** El ejecutor de casos base según su tipo (el que aporta el consumidor). */
function ejecutarChequeo(chequeo: TChequeo): Promise<TResultadoChequeo> {
  if (chequeo.tipo === "comando") {
    if (!chequeo.comando) return Promise.resolve({ ok: false, detalle: "chequeo de tipo comando sin comando" });
    return correrComando(chequeo.comando, chequeo.timeoutMs);
  }
  if (chequeo.tipo === "endpoint") {
    if (!chequeo.endpoint) return Promise.resolve({ ok: false, detalle: "chequeo de tipo endpoint sin endpoint" });
    return correrEndpoint(chequeo.endpoint, chequeo.timeoutMs);
  }
  return Promise.resolve({ ok: false, detalle: `el tipo ${chequeo.tipo} necesita un ejecutor en proceso (no lo corre la CLI)` });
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

/** La llave publica del dia del sistema de errores (la pide el propio API: `GET /errores/llave`). */
async function llaveDelDia(base: string): Promise<string> {
  const dada = opcion("llave") ?? Deno.env.get("SALUD_LLAVE");
  if (dada) return dada;
  const res = await fetch(`${base}/errores/llave`);
  if (!res.ok) throw new Error(`el API no dio la llave del dia (http ${res.status})`);
  const doc: unknown = await res.json();
  const llave = textoDe(doc, "llave");
  if (!llave) throw new Error("el API no devolvio la llave del dia");
  return llave;
}

/**
 * Reporta la falla CONFIRMADA al sistema de errores de DER (best effort: nunca rompe la vuelta).
 *
 * La diferencia con la CLI del kit: el cuerpo lleva `apporigin` (la app de la cabecera de la suite) y `tipo:
 * "sistema"` (así el sistema de errores deduplica por huella: la misma invariante sobre el mismo objeto NO genera
 * dos errores, cuenta la repetición).
 */
function reportarA(baseUrl: string): TReportadorFalla {
  const base = baseUrl.replace(/\/$/, "");
  return async (falla): Promise<void> => {
    const descripcion = `Falla de consistencia confirmada (${falla.intentos} intentos). Criterio: ${falla.criterio}. Detalle: ${falla.detalle}. App: ${falla.app}. Admin: ${falla.admin}. Evidencia: ${falla.evidencia ?? "sin evidencia"}.`;
    try {
      const llave = await llaveDelDia(base);
      const res = await fetch(`${base}/errores/reportar`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          titulo: `Salud de ${falla.api}: ${falla.caso}`,
          descripcion,
          llave,
          tipo: "sistema",
          severidad: "alta",
          ruta: falla.caso,
          apporigin: falla.app,
          contexto: { admin: falla.admin, caso: falla.caso, api: falla.api },
        }),
      });
      if (!res.ok) console.error(`[salud] el sistema de errores respondio ${res.status}: ${falla.caso}`);
    } catch (e) {
      console.error(`[salud] no se pudo reportar la falla de ${falla.caso}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
}

/** La vuelta de consistencia: comprueba la suite, reconfirma los rojos y reporta los confirmados. */
async function cmdCorrer(): Promise<number> {
  const ruta = rutaSuite();
  if (!existsSync(ruta)) {
    console.error(`[salud] falta la suite ${ruta}`);
    return 2;
  }
  const crudo: unknown = JSON.parse(readFileSync(ruta, "utf8"));
  const def = ZSuiteConsistencia.parse(crudo);
  const almacen = abrirAlmacen(rutaSqlite());
  const baseUrl = opcion("reportar");
  const resumen = await correrConsistencia({
    definicion: def,
    almacen,
    ejecutar: ejecutarChequeo,
    reportar: baseUrl ? reportarA(baseUrl) : undefined,
  });
  almacen.cerrar();
  console.log(`[salud] ${JSON.stringify(resumen)}`);
  return resumen.reportados > 0 ? 1 : 0;
}

/** El último estado por contexto (las corridas, los casos y los cooldowns). */
function cmdEstado(): number {
  const almacen = abrirAlmacen(rutaSqlite());
  const salida: Record<string, unknown> = {};
  for (const contexto of ["e2e", "consistencia"] as const) {
    salida[contexto] = {
      corridas: almacen.contarContexto("salud_corridas", contexto),
      chequeos: almacen.contarContexto("salud_chequeos", contexto),
      cooldowns: almacen.contarContexto("salud_cooldowns", contexto),
    };
  }
  almacen.cerrar();
  console.log(JSON.stringify(salida, null, 2));
  return 0;
}

/** Purga los registros con más de N días (la retención son 30). */
function cmdPurgar(): number {
  const dias = Number(opcion("dias", "30"));
  const almacen = abrirAlmacen(rutaSqlite());
  const total = almacen.purgar(Number.isFinite(dias) && dias > 0 ? dias : 30);
  almacen.cerrar();
  console.log(`[salud] purga: ${total} registros con mas de ${dias} dias`);
  return 0;
}

/** El programa. */
function main(): Promise<number> {
  const comando = Deno.args[0] ?? "estado";
  if (comando === "correr") return cmdCorrer();
  if (comando === "estado") return Promise.resolve(cmdEstado());
  if (comando === "purgar") return Promise.resolve(cmdPurgar());
  console.error("[salud] comandos: correr | estado | purgar");
  return Promise.resolve(2);
}

Deno.exit(await main());
