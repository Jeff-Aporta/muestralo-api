#!/usr/bin/env -S deno run -A
// verificar-pin-der.ts — EL PIN DE DER ES EL MISMO EN TODO EL REPO (gate de la raiz de cada app).
//
// POR QUE: la raiz de cada app es una UNIDAD AUTONOMA que el bot monta en solo lectura y
// ejecuta con el runtime que DECLARA la raiz (si tiene deno.json, la corre con Deno: consume DER por CDN con SHA
// fijo). Eso obliga a que cada raiz lleve su propio deno.json con el import map de DER... y entonces el SHA
// aparece en dos sitios. Este gate es el que garantiza que los dos digan LO MISMO.
//
// QUE HACE: recorre todos los deno.json del repo, saca el SHA de "@Jeff-Aporta/DER/" y falla (codigo 1) si:
//   - hay mas de un SHA distinto, o
//   - el pin no es un SHA de 40 hex (nunca @main, nunca una etiqueta), o
//   - hay un deno.json sin pin de DER.
//
// Codigos: 0 verde · 1 rojo. Salida: JSON (--json) o texto.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const CLAVE = "@Jeff-Aporta/DER/";
const RAIZ_REPO = Deno.args[0] && !Deno.args[0].startsWith("--") ? Deno.args[0] : Deno.cwd();
const JSON_SALIDA = Deno.args.includes("--json");
const IGNORADOS = new Set([".git", "node_modules", "dist", ".deno", "coverage", ".tmp", "vendor"]);

const barra = (p: string) => p.split(sep).join("/");

/** Todos los deno.json del repo (el del repo y el de cada raiz). */
function denoJsons(dir: string): string[] {
  const salida: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORADOS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) salida.push(...denoJsons(p));
    else if (e.name === "deno.json") salida.push(p);
  }
  return salida;
}

/** El SHA de DER que declara un deno.json (null si no declara). */
function pinDe(ruta: string): { sha?: string; url?: string; error?: string } {
  let conf;
  try {
    conf = JSON.parse(readFileSync(ruta, "utf8"));
  } catch (e) {
    return { error: "deno.json ilegible: " + (e instanceof Error ? e.message : String(e)) };
  }
  const valor = conf?.imports?.[CLAVE];
  if (!valor) return { error: 'no declara "' + CLAVE + '"' };
  const m = String(valor).match(/@([0-9a-f]{40})\//);
  if (!m) return { error: "el pin no es un SHA de 40 hex: " + valor };
  return { sha: m[1], url: String(valor) };
}

const ficheros = existsSync(RAIZ_REPO) ? denoJsons(RAIZ_REPO) : [];
const hallazgos: { fichero: string; sha?: string; error?: string }[] = [];
const shas = new Set<string>();
for (const f of ficheros.sort()) {
  const rel = barra(relative(RAIZ_REPO, f));
  const r = pinDe(f);
  if (r.error) hallazgos.push({ fichero: rel, error: r.error });
  else {
    shas.add(r.sha as string);
    hallazgos.push({ fichero: rel, sha: r.sha });
  }
}

const errores: string[] = [];
if (!ficheros.length) errores.push("no hay ningun deno.json en el repo");
if (shas.size > 1) errores.push("hay " + shas.size + " SHA distintos de DER: " + [...shas].join(", "));
for (const h of hallazgos) if (h.error) errores.push(h.fichero + ": " + h.error);

const res = {
  repo: barra(RAIZ_REPO),
  denoJsons: hallazgos.length,
  sha: shas.size === 1 ? [...shas][0] : null,
  errores,
  ok: errores.length === 0,
};

if (JSON_SALIDA) {
  console.log(JSON.stringify(res, null, 2));
} else {
  console.log("PIN DE DER: " + (res.sha ?? "NINGUNO") + " (" + res.denoJsons + " deno.json)");
  for (const h of hallazgos) console.log("  " + h.fichero + ": " + (h.error ?? h.sha));
  if (res.ok) console.log("VERDE: todos los deno.json declaran el MISMO SHA de DER.");
  else {
    console.log("ROJO:");
    for (const e of errores) console.log("  - " + e);
  }
}
Deno.exit(res.ok ? 0 : 1);
