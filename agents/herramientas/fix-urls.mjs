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
for (const linea of g(["diff", "--cached", "--name-status", "-M"]).split("\n")) {
  if (!linea.trim()) continue;
  const [estado, ...resto] = linea.split("\t");
  if (estado.startsWith("R")) movidos.set(resto[0], resto[1]);
}

/** @type {Map<string, string>} ruta nueva -> ruta vieja */
const nuevos = new Map([...movidos].map(([viejo, nuevo]) => [nuevo, viejo]));

const SALTAR = new Set(["node_modules", ".git", "dist", "vendor", "build", "coverage", ".deno", ".tmp", ".cache"]);
const CODE = new Set([".ts", ".tsx", ".mts", ".js", ".mjs", ".cjs"]);

/** @returns {string[]} */
function ficheros(dir) {
  const out = [];
  let entradas = [];
  try { entradas = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entradas) {
    if (SALTAR.has(e.name)) continue;
    const ruta = resolve(dir, e.name);
    if (e.isDirectory()) out.push(...ficheros(ruta));
    else if (CODE.has(ruta.slice(ruta.lastIndexOf(".")))) out.push(ruta);
  }
  return out;
}

/** Ruta relativa desde `desde` hasta `hasta`, con `./` al principio y separadores POSIX. */
function relativa(desde, hasta) {
  let r = relative(desde, hasta).split(sep).join("/");
  if (!r.startsWith(".")) r = `./${r}`;
  return r;
}

/**
 * Busca la ruta NUEVA de un destino viejo, PROBANDO todas las extensiones.
 *
 * @param {string} relViejo
 * @returns {string|null}
 */
function buscarMovido(relViejo) {
  if (movidos.has(relViejo)) return movidos.get(relViejo);
  const m = /\.(js|mjs|ts|tsx|mts|json|scss|md|ogg)$/.exec(relViejo);
  if (!m) return null;
  const extViejo = m[1];
  const base = relViejo.slice(0, -extViejo.length - 1);
  for (const ext of [".ts", ".tsx", ".mts", ".js", ".mjs", ".json", ".ogg", ".md"]) {
    const cand = base + ext;
    if (!movidos.has(cand)) continue;
    const nuevo = movidos.get(cand);
    const m2 = /\.[^./]+$/.exec(nuevo);
    const extNuevo = m2 ? m2[0] : "";
    return nuevo.slice(0, nuevo.length - extNuevo.length) + "." + extViejo;
  }
  return null;
}

/** La ruta de un destino viejo, tal cual (con su extension), o `null` si no existe. */
function rutaDe(relViejo) {
  return relViejo;
}

// `new URL("<spec>", import.meta.url)` y `new URL("<spec>", import.meta.url)`
const patronUrl = /new URL\(\s*(["'])([^"']+)\1\s*,\s*import\.meta\.url\s*\)/g;
// `join(import.meta.dirname, "segunda", ...)`
const patronJoin = /join\(\s*import\.meta\.dirname\s*,\s*((?:"[^"]*"\s*,\s*)*"[^"]*")\s*\)/g;

let tocados = 0;
let rutas = 0;
for (const ruta of ficheros(raiz)) {
  const rel = relative(raiz, ruta).split(sep).join("/");
  const rutaVieja = nuevos.get(rel) ?? rel;
  const dirViejo = resolve(raiz, dirname(rutaVieja));
  const dirNuevo = dirname(ruta);
  const txt = readFileSync(ruta, "utf8");

  let nuevo = txt.replace(patronUrl, (todo, comilla, spec) => {
    if (!spec.startsWith(".")) return todo;
    const destinoViejo = resolve(dirViejo, spec);
    const relViejo = relative(raiz, destinoViejo).split(sep).join("/");
    const movido = buscarMovido(relViejo);
    const destinoNuevo = movido ?? rutaDe(relViejo);
    const espNuevo = relativa(dirNuevo, resolve(raiz, destinoNuevo));
    if (espNuevo === spec) return todo;
    rutas++;
    return `new URL(${comilla}${espNuevo}${comilla}, import.meta.url)`;
  });

  nuevo = nuevo.replace(patronJoin, (todo, argumentos) => {
    const partes = argumentos.split(",").map((p) => p.trim().replace(/^"|"$/g, "")).filter(Boolean);
    if (!partes.length) return todo;
    const primera = partes[0];
    if (!primera.startsWith("..")) return todo;
    const destinoViejo = resolve(dirViejo, partes.join("/"));
    const relViejo = relative(raiz, destinoViejo).split(sep).join("/");
    const movido = buscarMovido(relViejo);
    const destinoNuevo = movido ?? rutaDe(relViejo);
    const relNuevo = relative(dirNuevo, resolve(raiz, destinoNuevo)).split(sep).join("/");
    if (relNuevo === partes.join("/")) return todo;
    const nuevoArgs = relNuevo.split("/").map((p) => JSON.stringify(p)).join(", ");
    rutas++;
    return `join(import.meta.dirname, ${nuevoArgs})`;
  });

  if (nuevo !== txt) {
    writeFileSync(ruta, nuevo);
    tocados++;
  }
}
console.log(`rutas recalculadas: ${rutas} en ${tocados} ficheros`);
