#!/usr/bin/env -S deno run -A
// verificar-autonomia.ts — LAS CAPACIDADES DE ESTA APP, COMPROBADAS POR SCRIPT (brief 07).
//
// POR QUE: el objetivo del autor es que «el sistema pueda funcionar solo así no haya agentes en el futuro». Eso
// solo es verdad si cada capacidad de la app la hace un SCRIPT. Este script es el que las comprueba y las dice.
//
// QUE HACE (lee `agents/autonomia.json`, la declaración de las capacidades de esta app):
//   · salud             · la app está en pie (salud LOCAL: el arranque y su base; SIN red)
//   · errores           · la bandeja de errores está drenada (pendientes ≤ umbral)
//   · runbooks          · cada runbook tiene su script (y no delega en el admin)
//   · tareas-periodicas · ninguna tarea periódica de la app depende de un agente
//
// QUE NO HACE (nunca):
//   · No llama a la red: ni una petición HTTP, ni un SSH. Solo lee ficheros y la base (en solo lectura).
//   · No invoca a nadie: ni a un admin, ni a un agente. Comprueba y lo dice.
//
// USO:
//   deno run -A agents/scripts/verificar-autonomia.ts
//   deno run -A agents/scripts/verificar-autonomia.ts --json
//   deno run -A agents/scripts/verificar-autonomia.ts --salida autonomia.json
//
// CODIGOS: 0 todas las capacidades en verde · 1 algun FALLO · 2 uso malo.

import { type Dirent, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import type {
  CapacidadDeclarada,
  CoincidenciaPatron,
  DeclaracionAutonomia,
  ReferenciaRunbook,
  ResultadoCapacidad,
} from "./schemas.ts";

/** La raiz de este repo (el script vive en `agents/scripts/`). */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** La declaracion de las capacidades de la app. */
const DECLARACION = join(RAIZ, "agents", "autonomia.json");

const leerTexto = (f: string): string => {
  try {
    return readFileSync(f, "utf8");
  } catch {
    return "";
  }
};
/** Lee un JSON de disco (o `null` si no se puede): lo que devuelve es `unknown`, se estrecha al usarlo. */
const leerJson = (f: string): unknown => {
  try {
    return JSON.parse(leerTexto(f));
  } catch {
    return null;
  }
};
/** Parsea un texto JSON (sin leerlo de disco) y devuelve un objeto plano, o `null`. */
const parsearJson = (t: unknown): Record<string, unknown> | null => {
  try {
    const datos: unknown = JSON.parse(String(t ?? "").trim());
    if (typeof datos !== "object" || datos === null || Array.isArray(datos)) return null;
    return { ...datos };
  } catch {
    return null;
  }
};
/** Si lo leído es una declaración de capacidades (por su forma: la frontera del JSON). */
function esDeclaracion(valor: unknown): valor is DeclaracionAutonomia {
  if (typeof valor !== "object" || valor === null) return false;
  const registro: Record<string, unknown> = { ...valor };
  if (registro["app"] !== undefined && typeof registro["app"] !== "string") return false;
  if (registro["patrones"] !== undefined && !Array.isArray(registro["patrones"])) return false;
  const capacidades = registro["capacidades"];
  return typeof capacidades === "object" && capacidades !== null && !Array.isArray(capacidades);
}
const recortar = (s: unknown, n = 180): string => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const escapar = (s: string): string => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Los ficheros de una carpeta (y de sus subcarpetas), con los que cumplen el filtro. */
function listar(dir: string, filtro: (nombre: string) => boolean = () => true): string[] {
  const out: string[] = [];
  let dentro: Dirent[] = [];
  try {
    dentro = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of dentro) {
    const f = join(dir, e.name);
    if (e.isDirectory()) out.push(...listar(f, filtro));
    else if (filtro(e.name)) out.push(f);
  }
  return out;
}

/** Las frases que delatan que una tarea depende de una persona o de un agente (fichero y linea). */
function buscarPatrones(ficheros: string[], patrones: string[] | undefined): CoincidenciaPatron[] {
  const hits: CoincidenciaPatron[] = [];
  if (!patrones?.length) return hits;
  const re = new RegExp("(" + patrones.map(escapar).join("|") + ")", "i");
  for (const f of ficheros) {
    const texto = leerTexto(f);
    if (!texto) continue;
    const lineas = texto.split(/\r?\n/);
    for (let i = 0; i < lineas.length; i++) {
      const linea = lineas[i] ?? "";
      const m = re.exec(linea);
      if (m) hits.push({ fichero: f, linea: i + 1, patron: m[1] ?? "", texto: recortar(linea) });
    }
  }
  return hits;
}

/** Los scripts que menciona un runbook (con la linea en la que los menciona). */
function referenciasScript(texto: string): ReferenciaRunbook[] {
  const out: ReferenciaRunbook[] = [];
  const vistos = new Set<string>();
  const meter = (crudo: unknown, linea: number) => {
    const t = String(crudo ?? "").trim().replace(/[),.;:]+$/, "");
    if (!t || t.includes("*") || /^https?:/i.test(t) || /^</.test(t)) return;
    const esTs = /\.ts$/i.test(t);
    if (!esTs && !/\.(mjs|js|sh|ps1|py|cjs|bat)$/i.test(t)) return;
    if (esTs && !/(^|\/)scripts\//i.test(t)) return; // un .ts que no esta en scripts/ es codigo, no script
    if (vistos.has(t)) return;
    vistos.add(t);
    out.push({ texto: t, linea });
  };
  const lineas = String(texto ?? "").split(/\r?\n/);
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i] ?? "";
    for (const m of l.matchAll(/\]\(([^)\s]+)\)/g)) meter(m[1], i + 1);
    for (const m of l.matchAll(/[A-Za-z0-9_.@/-]*[A-Za-z0-9_.-]+\.(?:mjs|js|ts|sh|ps1|py|cjs|bat)(?![A-Za-z0-9])/g)) {
      meter(m[0], i + 1);
    }
  }
  return out;
}

/** El binario de deno (el runtime de los scripts de esta app). */
function binarioDeno() {
  const propio = globalThis.Deno?.execPath?.();
  if (propio) return propio;
  const r = spawnSync("deno", ["--version"], { encoding: "utf8", timeout: 20000 });
  return r.error || r.status !== 0 ? "" : "deno";
}

/* ─────────────────────────── LAS COMPROBACIONES ─────────────────────────── */

const ok = (
  id: string,
  titulo: string,
  motivo: string,
  extra: Partial<ResultadoCapacidad> = {},
): ResultadoCapacidad => ({
  id,
  titulo,
  ok: true,
  motivo,
  ...extra,
});
const fallo = (
  id: string,
  titulo: string,
  motivo: string,
  extra: Partial<ResultadoCapacidad> = {},
): ResultadoCapacidad => ({
  id,
  titulo,
  ok: false,
  motivo,
  ...extra,
});

/** La app esta en pie: su arranque existe (y su base, si se declara). */
function comprobarSaludLocal(cap: CapacidadDeclarada): ResultadoCapacidad {
  const ficheros = cap.fichero ? [cap.fichero] : [];
  const faltan = ficheros.filter((f) => !existsSync(join(RAIZ, f)));
  if (faltan.length) {
    return fallo(cap.id, cap.titulo ?? cap.id, `no esta: ${faltan.join(", ")}`, {
      fichero: join(RAIZ, cap.fichero ?? ""),
    });
  }
  return ok(cap.id, cap.titulo ?? cap.id, `en pie (${ficheros.join(", ") || "sin fichero declarado"})`);
}

/** La bandeja de errores esta drenada: lo dice el script que la consulta (en solo lectura). */
function comprobarErrores(cap: CapacidadDeclarada): ResultadoCapacidad {
  const titulo = cap.titulo ?? cap.id;
  if (!cap.script) return fallo(cap.id, titulo, "la capacidad no declara el script que la comprueba");
  const ruta = join(RAIZ, cap.script);
  if (!existsSync(ruta)) return fallo(cap.id, titulo, `falta el script: ${cap.script}`, { fichero: ruta });
  const deno = binarioDeno();
  if (!deno) return fallo(cap.id, titulo, `no hay deno para ejecutar ${cap.script}`, { fichero: ruta });
  const r = spawnSync(deno, ["run", "-A", ruta, ...(cap.args ?? [])], {
    cwd: RAIZ,
    encoding: "utf8",
    timeout: 120000,
  });
  if (r.error || r.status !== 0) {
    return fallo(
      cap.id,
      titulo,
      `${cap.script} termino con codigo ${r.status}: ${recortar(r.stderr ?? r.error?.message)}`,
      {
        fichero: ruta,
      },
    );
  }
  const json = parsearJson(r.stdout);
  if (!json) return fallo(cap.id, titulo, `${cap.script} no devolvio JSON`, { fichero: ruta });
  const pendientes = Number(json.total ?? json.pendientes ?? (Array.isArray(json.errores) ? json.errores.length : 0));
  const umbral = Number(cap.umbral ?? 0);
  return pendientes <= umbral
    ? ok(cap.id, titulo, `${pendientes} errores pendientes (umbral ${umbral})`)
    : fallo(cap.id, titulo, `${pendientes} errores pendientes (umbral ${umbral})`, {
      fichero: join(RAIZ, cap.fichero ?? cap.script),
    });
}

/** Cada runbook tiene su script (y no delega en el admin). */
function comprobarRunbooks(cap: CapacidadDeclarada, patrones: string[]): ResultadoCapacidad {
  const titulo = cap.titulo ?? cap.id;
  const carpeta = join(RAIZ, cap.carpeta ?? "agents/runbooks");
  const excluir = new Set(cap.excluir ?? ["README.md", "PLANTILLA.md"]);
  const runbooks = listar(carpeta, (n) => n.endsWith(".md")).filter((f) => !excluir.has(basename(f)));
  if (!runbooks.length) {
    return fallo(cap.id, titulo, `no hay runbooks en ${cap.carpeta ?? "agents/runbooks"}`, { fichero: carpeta });
  }
  const problemas = [];
  for (const f of runbooks) {
    const texto = leerTexto(f);
    const hit = buscarPatrones([f], patrones)[0];
    if (hit) {
      problemas.push({ fichero: f, linea: hit.linea, motivo: `delega en un agente: «${hit.patron}»` });
      continue;
    }
    const refs = referenciasScript(texto);
    const vivos = refs.filter((r) => existeScript(r, f));
    if (!vivos.length) {
      const primero = refs[0];
      problemas.push({
        fichero: f,
        linea: primero?.linea ?? 1,
        motivo: refs.length
          ? `el runbook no tiene script (los que menciona no existen: ${refs.map((r) => r.texto).join(", ")})`
          : "el runbook no menciona ningun script",
      });
    }
  }
  if (!problemas.length) return ok(cap.id, titulo, `${runbooks.length} runbooks, todos con su script`);
  const p = problemas[0];
  if (!p) throw new Error("sin problemas");
  return fallo(
    cap.id,
    titulo,
    `${problemas.length} de ${runbooks.length} runbooks sin script propio: ${p.motivo}`,
    {
      fichero: p.fichero,
      linea: p.linea,
      detalle: problemas,
    },
  );
}

/** Ninguna tarea periodica depende de un agente. */
function comprobarEscaneo(cap: CapacidadDeclarada, patrones: string[]): ResultadoCapacidad {
  const titulo = cap.titulo ?? cap.id;
  if (!patrones?.length) return fallo(cap.id, titulo, "no hay patrones declarados (agents/autonomia.json)");
  const ficheros = [];
  for (const carpeta of cap.carpetas ?? []) {
    for (const f of listar(join(RAIZ, carpeta))) ficheros.push(f);
  }
  const hits = buscarPatrones(ficheros, patrones);
  if (!hits.length) {
    return ok(
      cap.id,
      titulo,
      `ninguna tarea periodica depende de un agente (${ficheros.length} ficheros revisados)`,
    );
  }
  const h = hits[0];
  if (!h) throw new Error("sin hallazgos");
  return fallo(cap.id, titulo, `${hits.length} tarea(s) dependen de un agente: «${h.patron}»`, {
    fichero: h.fichero,
    linea: h.linea,
    detalle: hits,
  });
}

/** Existe el script que menciona el runbook (relativo al runbook o a la app). */
function existeScript(ref: ReferenciaRunbook, runbook: string): boolean {
  const t = ref.texto;
  const candidatos: string[] = [];
  if (t.startsWith("../") || t.startsWith("./")) candidatos.push(join(dirname(runbook), t));
  else {
    candidatos.push(join(RAIZ, t.replace(/^\/+/, "")));
    candidatos.push(join(dirname(runbook), t));
  }
  for (const c of candidatos) {
    try {
      if (existsSync(c) && statSync(c).isFile()) return true;
    } catch {
      // sigue
    }
  }
  return false;
}

/* ─────────────────────────── LA CLI ─────────────────────────── */

const AYUDA = `verificar-autonomia.ts — las capacidades de esta app, comprobadas por script (sin red).

  deno run -A agents/scripts/verificar-autonomia.ts [--json] [--salida <fichero>]

  --json          imprime el JSON por stdout (por defecto tambien).
  --salida <f>    escribe el JSON tambien en ese fichero.
`;

function argumentos(argv: string[]) {
  const salida = { json: false, salida: "", ayuda: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (a === "--json") salida.json = true;
    else if (a === "--ayuda" || a === "--help" || a === "-h") salida.ayuda = true;
    else if (a === "--salida") {
      const valor = argv[++i];
      if (!valor || valor.startsWith("--")) throw new Error("--salida necesita la ruta del fichero");
      salida.salida = valor;
    } else throw new Error(`Opcion desconocida: ${a}`);
  }
  return salida;
}

let opciones: ReturnType<typeof argumentos>;
try {
  opciones = argumentos(Deno.args);
} catch (e) {
  console.error(`verificar-autonomia: ${e instanceof Error ? e.message : String(e)}`);
  console.error(AYUDA);
  Deno.exit(2);
}

if (opciones.ayuda) {
  console.log(AYUDA);
  Deno.exit(0);
}

const cruda = leerJson(DECLARACION);
const declaracion: DeclaracionAutonomia | null = esDeclaracion(cruda) ? cruda : null;
if (!declaracion?.capacidades) {
  console.error(`verificar-autonomia: no se pudo leer la declaracion de capacidades: ${DECLARACION}`);
  Deno.exit(2);
}

const patrones = declaracion.patrones ?? [];
const capacidades: ResultadoCapacidad[] = [];
for (const [id, cap] of Object.entries(declaracion.capacidades)) {
  const declaracionCap = { id, ...cap };
  let res: ResultadoCapacidad;
  try {
    if (cap.comprobacion === "salud-local") res = comprobarSaludLocal(declaracionCap);
    else if (cap.comprobacion === "errores") res = comprobarErrores(declaracionCap);
    else if (cap.comprobacion === "runbooks") res = comprobarRunbooks(declaracionCap, patrones);
    else if (cap.comprobacion === "escaneo") res = comprobarEscaneo(declaracionCap, patrones);
    else res = fallo(id, cap.titulo ?? id, `comprobacion desconocida: ${cap.comprobacion}`);
  } catch (e) {
    res = fallo(id, cap.titulo ?? id, `la comprobacion fallo: ${recortar(e instanceof Error ? e.message : e)}`);
  }
  capacidades.push(res);
}

const salida = {
  app: declaracion.app ?? "muestralo-api",
  consulta: new Date().toISOString(),
  declaracion: DECLARACION,
  verde: capacidades.every((c) => c.ok),
  capacidades,
};

const json = JSON.stringify(salida, null, 2);
console.log(json);
if (opciones.salida) {
  try {
    writeFileSync(opciones.salida, json + "\n");
  } catch (e) {
    console.error(
      `verificar-autonomia: no se pudo escribir ${opciones.salida}: ${e instanceof Error ? e.message : String(e)}`,
    );
    Deno.exit(2);
  }
}
Deno.exit(salida.verde ? 0 : 1);
