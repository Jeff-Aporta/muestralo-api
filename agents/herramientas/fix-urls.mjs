#!/usr/bin/env node
// @ts-check
/**
 * `fix-urls.mjs` — reescribe las RUTAS que viven dentro de cadenas: las de `new URL("...", import.meta.url)`
 * y las de `join(import.meta.dirname, "..")`.
 *
 * `reimports.mjs` solo arregla los especificadores de `import`/`from`. Estas rutas no las toca nadie:
 * cuando el fichero se mueve de sitio (o cuando el destino se mueve), hay que recalcular la ruta
 * RELATIVA a mano. Es la trampa que mas caro sale en una folderizacion.
 *
 * Uso:
 *   node agents/herramientas/fix-urls.mjs .
 */

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";

const raiz = resolve(process.argv[2] ?? ".");
const g = (args) => execFileSync("git", args, { cwd: raiz, encoding: "utf8", maxBuffer: 1 << 28 });

/** @type {Map<string, string>} ruta vieja -> ruta nueva */
const movidos = new Map();
for (const line of g(["diff", "--cached", "--name-status", "-M"]).split("\n")) {
  if (!line.trim()) continue;
  const [state, ...resto] = line.split("\t");
  if (state.startsWith("R")) movidos.set(resto[0], resto[1]);
}

/** @type {Map<string, string>} ruta nueva -> ruta vieja */
const newPaths = new Map([...movidos].map(([viejo, newPath]) => [newPath, viejo]));

const SALTAR = new Set(["node_modules", ".git", "dist", "vendor", "build", "coverage", ".deno", ".tmp", ".cache"]);
const CODE = new Set([".ts", ".tsx", ".mts", ".js", ".mjs", ".cjs"]);

/** @returns {string[]} */
function ficheros(dir) {
  const out = [];
  let inputs = [];
  try { inputs = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of inputs) {
    if (SALTAR.has(e.name)) continue;
    const route = resolve(dir, e.name);
    if (e.isDirectory()) out.push(...ficheros(route));
    else if (CODE.has(route.slice(route.lastIndexOf(".")))) out.push(route);
  }
  return out;
}

/** Ruta relativa desde `desde` hasta `hasta`, con `./` al principio y separadores POSIX. */
function relativa(desde, until) {
  let r = relative(desde, until).split(sep).join("/");
  if (!r.startsWith(".")) r = `./${r}`;
  return r;
}

/**
 * Busca la ruta NUEVA de un destino viejo, PROBANDO todas las extensiones.
 *
 * @param {string} relViejo
 * @returns {string|null}
 */
function searchMovido(relViejo) {
  if (movidos.has(relViejo)) return movidos.get(relViejo);
  const m = /\.(js|mjs|ts|tsx|mts|json|scss|md|ogg)$/.exec(relViejo);
  if (!m) return null;
  const extViejo = m[1];
  const base = relViejo.slice(0, -extViejo.length - 1);
  for (const ext of [".ts", ".tsx", ".mts", ".js", ".mjs", ".json", ".ogg", ".md"]) {
    const cand = base + ext;
    if (!movidos.has(cand)) continue;
    const newPath = movidos.get(cand);
    const m2 = /\.[^./]+$/.exec(newPath);
    const extCreated = m2 ? m2[0] : "";
    return newPath.slice(0, newPath.length - extCreated.length) + "." + extViejo;
  }
  return null;
}

/** La ruta de un destino viejo, tal cual (con su extension), o `null` si no existe. */
function routeOf(relViejo) {
  return relViejo;
}

// `new URL("<spec>", import.meta.url)` y `new URL("<spec>", import.meta.url)`
const patronUrl = /new URL\(\s*(["'])([^"']+)\1\s*,\s*import\.meta\.url\s*\)/g;
// `join(import.meta.dirname, "segunda", ...)`
const patronJoin = /join\(\s*import\.meta\.dirname\s*,\s*((?:"[^"]*"\s*,\s*)*"[^"]*")\s*\)/g;

let tocados = 0;
let routes = 0;
for (const route of ficheros(raiz)) {
  const rel = relative(raiz, route).split(sep).join("/");
  const routeVieja = newPaths.get(rel) ?? rel;
  const dirViejo = resolve(raiz, dirname(routeVieja));
  const dirCreated = dirname(route);
  const txt = readFileSync(route, "utf8");

  let newPath = txt.replace(patronUrl, (all, comilla, spec) => {
    if (!spec.startsWith(".")) return all;
    const destinoViejo = resolve(dirViejo, spec);
    const relViejo = relative(raiz, destinoViejo).split(sep).join("/");
    const movido = searchMovido(relViejo);
    const destinoCreated = movido ?? routeOf(relViejo);
    const espCreated = relativa(dirCreated, resolve(raiz, destinoCreated));
    if (espCreated === spec) return all;
    routes++;
    return `new URL(${comilla}${espCreated}${comilla}, import.meta.url)`;
  });

  newPath = newPath.replace(patronJoin, (all, argumentos) => {
    const parts = argumentos.split(",").map((p) => p.trim().replace(/^"|"$/g, "")).filter(Boolean);
    if (!parts.length) return all;
    const first = parts[0];
    if (!first.startsWith("..")) return all;
    const destinoViejo = resolve(dirViejo, parts.join("/"));
    const relViejo = relative(raiz, destinoViejo).split(sep).join("/");
    const movido = searchMovido(relViejo);
    const destinoCreated = movido ?? routeOf(relViejo);
    const relCreated = relative(dirCreated, resolve(raiz, destinoCreated)).split(sep).join("/");
    if (relCreated === parts.join("/")) return all;
    const createdArgs = relCreated.split("/").map((p) => JSON.stringify(p)).join(", ");
    routes++;
    return `join(import.meta.dirname, ${createdArgs})`;
  });

  if (newPath !== txt) {
    writeFileSync(route, newPath);
    tocados++;
  }
}
console.log(`rutas recalculadas: ${routes} en ${tocados} ficheros`);
