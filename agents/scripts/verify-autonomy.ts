#!/usr/bin/env -S deno run -A
// verify-autonomy.ts — LAS CAPACIDADES DE ESTA APP, COMPROBADAS POR SCRIPT (brief 07).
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
//   deno run -A agents/scripts/verify-autonomy.ts
//   deno run -A agents/scripts/verify-autonomy.ts --json
//   deno run -A agents/scripts/verify-autonomy.ts --out autonomia.json
//
// CODIGOS: 0 todas las capacidades en verde · 1 algun FALLO · 2 uso malo.

import { type Dirent, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import type {
  DeclaredCapability,
  PatternMatch,
  AutonomyDeclaration,
  ReferenceRunbook,
  CapabilityResult,
} from "./schemas.ts";

/** La raiz de este repo (el script vive en `agents/scripts/`). */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** La declaracion de las capacidades de la app. */
const DECLARATION = join(RAIZ, "agents", "autonomia.json");

const readText = (f: string): string => {
  try {
    return readFileSync(f, "utf8");
  } catch {
    return "";
  }
};
/** Lee un JSON de disco (o `null` si no se puede): lo que devuelve es `unknown`, se estrecha al usarlo. */
const readJson = (f: string): unknown => {
  try {
    return JSON.parse(readText(f));
  } catch {
    return null;
  }
};
/** Parsea un texto JSON (sin leerlo de disco) y devuelve un objeto plano, o `null`. */
const parseJson = (t: unknown): Record<string, unknown> | null => {
  try {
    const data: unknown = JSON.parse(String(t ?? "").trim());
    if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
    return { ...data };
  } catch {
    return null;
  }
};
/** Si lo leído es una declaración de capacidades (por su forma: la frontera del JSON). */
function isDeclaration(value: unknown): value is AutonomyDeclaration {
  if (typeof value !== "object" || value === null) return false;
  const registry: Record<string, unknown> = { ...value };
  if (registry["app"] !== undefined && typeof registry["app"] !== "string") return false;
  if (registry["patrones"] !== undefined && !Array.isArray(registry["patrones"])) return false;
  const capabilities = registry["capacidades"];
  return typeof capabilities === "object" && capabilities !== null && !Array.isArray(capabilities);
}
const trimText = (s: unknown, n = 180): string => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const escapeRe = (s: string): string => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Los ficheros de una carpeta (y de sus subcarpetas), con los que cumplen el filtro. */
function list(dir: string, filter: (name: string) => boolean = () => true): string[] {
  const out: string[] = [];
  let inside: Dirent[] = [];
  try {
    inside = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of inside) {
    const f = join(dir, e.name);
    if (e.isDirectory()) out.push(...list(f, filter));
    else if (filter(e.name)) out.push(f);
  }
  return out;
}

/** Las frases que delatan que una tarea depende de una persona o de un agente (fichero y linea). */
function searchPatterns(ficheros: string[], patrones: string[] | undefined): PatternMatch[] {
  const hits: PatternMatch[] = [];
  if (!patrones?.length) return hits;
  const re = new RegExp("(" + patrones.map(escapeRe).join("|") + ")", "i");
  for (const f of ficheros) {
    const text = readText(f);
    if (!text) continue;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? "";
      const m = re.exec(line);
      if (m) hits.push({ file: f, line: i + 1, pattern: m[1] ?? "", text: trimText(line) });
    }
  }
  return hits;
}

/** Los scripts que menciona un runbook (con la linea en la que los menciona). */
function referencesScript(text: string): ReferenceRunbook[] {
  const out: ReferenceRunbook[] = [];
  const vistos = new Set<string>();
  const meter = (crudo: unknown, line: number) => {
    const t = String(crudo ?? "").trim().replace(/[),.;:]+$/, "");
    if (!t || t.includes("*") || /^https?:/i.test(t) || /^</.test(t)) return;
    const esTs = /\.ts$/i.test(t);
    if (!esTs && !/\.(mjs|js|sh|ps1|py|cjs|bat)$/i.test(t)) return;
    if (esTs && !/(^|\/)scripts\//i.test(t)) return; // un .ts que no esta en scripts/ es codigo, no script
    if (vistos.has(t)) return;
    vistos.add(t);
    out.push({ text: t, line: line });
  };
  const lines = String(text ?? "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] ?? "";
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
  title: string,
  reason: string,
  extra: Partial<CapabilityResult> = {},
): CapabilityResult => ({
  id,
  title: title,
  ok: true,
  reason: reason,
  ...extra,
});
const failure = (
  id: string,
  title: string,
  reason: string,
  extra: Partial<CapabilityResult> = {},
): CapabilityResult => ({
  id,
  title: title,
  ok: false,
  reason: reason,
  ...extra,
});

/** La app esta en pie: su arranque existe (y su base, si se declara). */
function checkHealthLocal(cap: DeclaredCapability): CapabilityResult {
  const ficheros = cap.fichero ? [cap.fichero] : [];
  const faltan = ficheros.filter((f) => !existsSync(join(RAIZ, f)));
  if (faltan.length) {
    return failure(cap.id, cap.titulo ?? cap.id, `no esta: ${faltan.join(", ")}`, {
      file: join(RAIZ, cap.fichero ?? ""),
    });
  }
  return ok(cap.id, cap.titulo ?? cap.id, `en pie (${ficheros.join(", ") || "sin fichero declarado"})`);
}

/** La bandeja de errores esta drenada: lo dice el script que la consulta (en solo lectura). */
function checkErrors(cap: DeclaredCapability): CapabilityResult {
  const title = cap.titulo ?? cap.id;
  if (!cap.script) return failure(cap.id, title, "la capacidad no declara el script que la comprueba");
  const route = join(RAIZ, cap.script);
  if (!existsSync(route)) return failure(cap.id, title, `falta el script: ${cap.script}`, { file: route });
  const deno = binarioDeno();
  if (!deno) return failure(cap.id, title, `no hay deno para ejecutar ${cap.script}`, { file: route });
  const r = spawnSync(deno, ["run", "-A", route, ...(cap.args ?? [])], {
    cwd: RAIZ,
    encoding: "utf8",
    timeout: 120000,
  });
  if (r.error || r.status !== 0) {
    return failure(
      cap.id,
      title,
      `${cap.script} termino con codigo ${r.status}: ${trimText(r.stderr ?? r.error?.message)}`,
      {
        file: route,
      },
    );
  }
  const json = parseJson(r.stdout);
  if (!json) return failure(cap.id, title, `${cap.script} no devolvio JSON`, { file: route });
  const pending = Number(json.total ?? json.pendientes ?? (Array.isArray(json.errores) ? json.errores.length : 0));
  const umbral = Number(cap.umbral ?? 0);
  return pending <= umbral
    ? ok(cap.id, title, `${pending} errores pendientes (umbral ${umbral})`)
    : failure(cap.id, title, `${pending} errores pendientes (umbral ${umbral})`, {
      file: join(RAIZ, cap.fichero ?? cap.script),
    });
}

/** Cada runbook tiene su script (y no delega en el admin). */
function checkRunbooks(cap: DeclaredCapability, patrones: string[]): CapabilityResult {
  const title = cap.titulo ?? cap.id;
  const folder = join(RAIZ, cap.carpeta ?? "agents/runbooks");
  const excluir = new Set(cap.excluir ?? [".md", "README.md", "PLANTILLA.md"]);
  const runbooks = list(folder, (n) => n.endsWith(".md")).filter((f) => !excluir.has(basename(f)));
  if (!runbooks.length) {
    return failure(cap.id, title, `no hay runbooks en ${cap.carpeta ?? "agents/runbooks"}`, { file: folder });
  }
  const problemas = [];
  for (const f of runbooks) {
    const text = readText(f);
    const hit = searchPatterns([f], patrones)[0];
    if (hit) {
      problemas.push({ file: f, line: hit.line, reason: `delega en un agente: «${hit.pattern}»` });
      continue;
    }
    const refs = referencesScript(text);
    const vivos = refs.filter((r) => existeScript(r, f));
    if (!vivos.length) {
      const first = refs[0];
      problemas.push({
        file: f,
        line: first?.line ?? 1,
        reason: refs.length
          ? `el runbook no tiene script (los que menciona no existen: ${refs.map((r) => r.text).join(", ")})`
          : "el runbook no menciona ningun script",
      });
    }
  }
  if (!problemas.length) return ok(cap.id, title, `${runbooks.length} runbooks, todos con su script`);
  const p = problemas[0];
  if (!p) throw new Error("sin problemas");
  return failure(
    cap.id,
    title,
    `${problemas.length} de ${runbooks.length} runbooks sin script propio: ${p.reason}`,
    {
      file: p.file,
      line: p.line,
      detail: problemas,
    },
  );
}

/** Ninguna tarea periodica depende de un agente. */
function checkScan(cap: DeclaredCapability, patrones: string[]): CapabilityResult {
  const title = cap.titulo ?? cap.id;
  if (!patrones?.length) return failure(cap.id, title, "no hay patrones declarados (agents/autonomia.json)");
  const ficheros = [];
  for (const folder of cap.carpetas ?? []) {
    for (const f of list(join(RAIZ, folder))) ficheros.push(f);
  }
  const hits = searchPatterns(ficheros, patrones);
  if (!hits.length) {
    return ok(
      cap.id,
      title,
      `ninguna tarea periodica depende de un agente (${ficheros.length} ficheros revisados)`,
    );
  }
  const h = hits[0];
  if (!h) throw new Error("sin hallazgos");
  return failure(cap.id, title, `${hits.length} tarea(s) dependen de un agente: «${h.pattern}»`, {
    file: h.file,
    line: h.line,
    detail: hits,
  });
}

/** Existe el script que menciona el runbook (relativo al runbook o a la app). */
function existeScript(ref: ReferenceRunbook, runbook: string): boolean {
  const t = ref.text;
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

const HELP = `verify-autonomy.ts — las capacidades de esta app, comprobadas por script (sin red).

  deno run -A agents/scripts/verify-autonomy.ts [--json] [--salida <fichero>]

  --json          imprime el JSON por stdout (por defecto tambien).
  --salida <f>    escribe el JSON tambien en ese fichero.
`;

function argumentos(argv: string[]) {
  const output = { json: false, salida: "", ayuda: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (a === "--json") output.json = true;
    else if (a === "--ayuda" || a === "--help" || a === "-h") output.ayuda = true;
    else if (a === "--salida") {
      const value = argv[++i];
      if (!value || value.startsWith("--")) throw new Error("--salida necesita la ruta del fichero");
      output.salida = value;
    } else throw new Error(`Opcion desconocida: ${a}`);
  }
  return output;
}

let options: ReturnType<typeof argumentos>;
try {
  options = argumentos(Deno.args);
} catch (e) {
  console.error(`verify-autonomy: ${e instanceof Error ? e.message : String(e)}`);
  console.error(HELP);
  Deno.exit(2);
}

if (options.ayuda) {
  console.log(HELP);
  Deno.exit(0);
}

const cruda = readJson(DECLARATION);
const declaration: AutonomyDeclaration | null = isDeclaration(cruda) ? cruda : null;
if (!declaration?.capacidades) {
  console.error(`verify-autonomy: no se pudo leer la declaracion de capacidades: ${DECLARATION}`);
  Deno.exit(2);
}

const patrones = declaration.patrones ?? [];
const capabilities: CapabilityResult[] = [];
for (const [id, cap] of Object.entries(declaration.capacidades)) {
  const declarationCap = { id, ...cap };
  let res: CapabilityResult;
  try {
    if (cap.comprobacion === "salud-local") res = checkHealthLocal(declarationCap);
    else if (cap.comprobacion === "errores") res = checkErrors(declarationCap);
    else if (cap.comprobacion === "runbooks") res = checkRunbooks(declarationCap, patrones);
    else if (cap.comprobacion === "escaneo") res = checkScan(declarationCap, patrones);
    else res = failure(id, cap.titulo ?? id, `comprobacion desconocida: ${cap.comprobacion}`);
  } catch (e) {
    res = failure(id, cap.titulo ?? id, `la comprobacion fallo: ${trimText(e instanceof Error ? e.message : e)}`);
  }
  capabilities.push(res);
}

const output = {
  app: declaration.app ?? "muestralo-api",
  queriedAt: new Date().toISOString(),
  declaration: DECLARATION,
  ok: capabilities.every((c) => c.ok),
  capabilities: capabilities,
};

const json = JSON.stringify(output, null, 2);
console.log(json);
if (options.salida) {
  try {
    writeFileSync(options.salida, json + "\n");
  } catch (e) {
    console.error(
      `verify-autonomy: no se pudo escribir ${options.salida}: ${e instanceof Error ? e.message : String(e)}`,
    );
    Deno.exit(2);
  }
}
Deno.exit(output.ok ? 0 : 1);
