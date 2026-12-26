#!/usr/bin/env -S deno run -A
// verify-der-pin.ts — EL PIN DE DER ES EL MISMO EN TODO EL REPO (gate de la raiz de cada app).
//
// POR QUE: la raiz de cada app es una UNIDAD AUTONOMA que el bot monta en solo lectura y
// ejecuta con el runtime que DECLARA la raiz (si tiene deno.json, la corre con Deno: consume DER por CDN con SHA
// fijo). Eso obliga a que cada raiz lleve su propio deno.json con el import map de DER... y entonces el SHA
// aparece en dos sitios. Este gate es el que garantiza que los dos digan LO MISMO.
//
// QUE HACE: recorre todos los deno.json del repo, saca el SHA de "@Jeff-Aporta/DER/" y falla (codigo 1) si:
//   - hay mas de un SHA distinto en el mismo ambito, o
//   - el pin no es un SHA de 40 hex (nunca @main, nunca una etiqueta), o
//   - hay un deno.json sin pin de DER, o
//   - un ambito declarado en `agents/scripts/messaging/PINES.json` no tiene el pin que dice, o el deno.json que
//     declara no existe.
//
// LOS AMBITOS: la base (el deno.json de la raiz del repo) y cada bot (que es un proceso y un despliegue con su
// propio runtime, y por eso tiene su propio deno.json). Cada ambito tiene UN SHA; los de ambitos distintos pueden
// ser distintos, pero cada uno esta DECLARADO en `PINES.json`: asi el pin es una decision y no un descuido. Un
// deno.json que no este en ningun ambito declarado tiene que llevar el SHA de la base.
//
// Codigos: 0 verde · 1 rojo. Salida: JSON (--json) o texto.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const KEY = "@Jeff-Aporta/DER/";
const RAIZ_REPO = Deno.args[0] && !Deno.args[0].startsWith("--") ? Deno.args[0] : Deno.cwd();
const JSON_OUTPUT = Deno.args.includes("--json");
const IGNORADOS = new Set([".git", "node_modules", "dist", ".deno", "coverage", ".tmp", "vendor"]);

const barra = (p: string) => p.split(sep).join("/");

/** Todos los deno.json del repo (el del repo y el de cada raiz). */
function denoJsons(dir: string): string[] {
  const output: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORADOS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) output.push(...denoJsons(p));
    else if (e.name === "deno.json") output.push(p);
  }
  return output;
}

/** El SHA de DER que declara un deno.json (null si no declara). */
function pinOf(route: string): { sha?: string; url?: string; error?: string } {
  let conf;
  try {
    conf = JSON.parse(readFileSync(route, "utf8"));
  } catch (e) {
    return { error: "deno.json ilegible: " + (e instanceof Error ? e.message : String(e)) };
  }
  const value = conf?.imports?.[KEY];
  if (!value) return { error: 'no declara "' + KEY + '"' };
  const m = String(value).match(/@([0-9a-f]{40})\//);
  if (!m) return { error: "el pin no es un SHA de 40 hex: " + value };
  return { sha: m[1], url: String(value) };
}

/** Un ambito declarado: un deno.json con su SHA. */
type Ambito = { nombre: string; fichero: string; sha: string; contrato?: string };

/** Los ambitos declarados en `PINES.json` (los bots). Los que no estan declarados son de la base. */
function ambitosDeclared(): { ambitos: Ambito[]; errores: string[] } {
  const errors: string[] = [];
  const ambitos: Ambito[] = [];
  const route = join(RAIZ_REPO, "agents", "scripts", "messaging", "PINES.json");
  if (!existsSync(route)) return { ambitos, errores: errors };
  let conf: unknown;
  try {
    conf = JSON.parse(readFileSync(route, "utf8"));
  } catch (e) {
    errors.push("PINES.json ilegible: " + (e instanceof Error ? e.message : String(e)));
    return { ambitos, errores: errors };
  }
  const bloque = (conf as { ambitos?: Record<string, { deno_json?: string; der?: string }> })?.ambitos ?? {};
  for (const [name, v] of Object.entries(bloque)) {
    const fichero = String(v?.deno_json ?? "").trim();
    const sha = String(v?.der ?? "").trim();
    const contrato = String((v as { contrato?: string })?.contrato ?? "").trim();
    if (!fichero || !sha) {
      errors.push("PINES.json: el ambito " + name + " no declara deno_json y der");
      continue;
    }
    if (!/^[0-9a-f]{40}$/.test(sha)) errors.push("PINES.json: el ambito " + name + " no declara un SHA de 40 hex");
    if (contrato && !/^[0-9a-f]{40}$/.test(contrato)) errors.push("PINES.json: el contrato del ambito " + name + " no es un SHA de 40 hex");
    ambitos.push({ nombre: name, fichero: barra(fichero), sha, ...(contrato ? { contrato } : {}) });
  }
  return { ambitos, errores: errors };
}

const { ambitos, errores: errorsAmbitos } = ambitosDeclared();
const porFichero = new Map(ambitos.map((a) => [a.fichero, a]));

const ficheros = existsSync(RAIZ_REPO) ? denoJsons(RAIZ_REPO) : [];
const hallazgos: { fichero: string; sha?: string; error?: string }[] = [];
const shas = new Set<string>();
const shasPorAmbito = new Map<string, Set<string>>();
for (const f of ficheros.sort()) {
  const rel = barra(relative(RAIZ_REPO, f));
  const r = pinOf(f);
  if (r.error) hallazgos.push({ fichero: rel, error: r.error });
  else {
    shas.add(r.sha as string);
    const ambito = porFichero.get(rel);
    const key = ambito ? ambito.nombre : "base";
    const collection = shasPorAmbito.get(key) ?? new Set<string>();
    collection.add(r.sha as string);
    shasPorAmbito.set(key, collection);
    hallazgos.push({ fichero: rel, sha: r.sha });
  }
}

const errors: string[] = [...errorsAmbitos];
if (!ficheros.length) errors.push("no hay ningun deno.json en el repo");
for (const h of hallazgos) if (h.error) errors.push(h.fichero + ": " + h.error);
// Un solo SHA por ambito.
for (const [ambito, collection] of shasPorAmbito) {
  if (collection.size > 1) errors.push("el ambito " + ambito + " declara " + collection.size + " SHA distintos de DER");
}
// La base: un solo SHA, y el mismo en todos sus deno.json.
const base = shasPorAmbito.get("base");
if (base && base.size > 1) errors.push("la base declara " + base.size + " SHA distintos de DER");
// Cada ambito declarado: su deno.json existe y lleva el SHA declarado.
for (const a of ambitos) {
  const h = hallazgos.find((x) => x.fichero === a.fichero);
  if (!h) errors.push("PINES.json: el ambito " + a.nombre + " declara " + a.fichero + ", que no existe");
  else if (h.sha !== a.sha) {
    errors.push("PINES.json: el ambito " + a.nombre + " declara " + a.sha + " y " + a.fichero + " lleva " + h.sha);
  }
}

// El pin del CONTRATO del mensaje (`dist/contrato/` de DER): si un ambito lo declara, su deno.json lo importa con ese SHA.
for (const a of ambitos) {
  if (!a.contrato) continue;
  try {
    const conf = JSON.parse(readFileSync(join(RAIZ_REPO, a.fichero), "utf8"));
    const url = String(conf?.imports?.["@Jeff-Aporta/contrato-mensaje/"] ?? "");
    if (!url.includes("@" + a.contrato + "/")) {
      errors.push("PINES.json: el ambito " + a.nombre + " declara el contrato " + a.contrato + " y " + a.fichero + " importa " + (url || "ninguno"));
    }
  } catch {
    // El deno.json ilegible ya se reporta arriba.
  }
}

const res = {
  repo: barra(RAIZ_REPO),
  denoJsons: hallazgos.length,
  sha: base && base.size === 1 ? [...base][0] : null,
  ambitos: ambitos.map((a) => ({ nombre: a.nombre, fichero: a.fichero, sha: a.sha })),
  errores: errors,
  ok: errors.length === 0,
};

if (JSON_OUTPUT) {
  console.log(JSON.stringify(res, null, 2));
} else {
  console.log("PIN DE DER: base " + (res.sha ?? "NINGUNO") + " (" + res.denoJsons + " deno.json)");
  for (const a of res.ambitos) console.log("  ambito " + a.nombre + ": " + a.sha + " (" + a.fichero + ")");
  for (const h of hallazgos) console.log("  " + h.fichero + ": " + (h.error ?? h.sha));
  if (res.ok) console.log("VERDE: cada ambito declara UN SHA de DER y todos los deno.json llevan un SHA de 40 hex.");
  else {
    console.log("ROJO:");
    for (const e of errors) console.log("  - " + e);
  }
}
Deno.exit(res.ok ? 0 : 1);
