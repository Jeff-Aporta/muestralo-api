#!/usr/bin/env node
// @ts-check
/**
 * `mover-rutas.mjs` — aplica el mapa de rutas de la ola de idioma: `git mv` de cada fichero o carpeta
 * y reescritura de los importadores que apuntan a las rutas viejas.
 *
 * Uso:
 *   node agents/herramientas/mover-rutas.mjs --raiz . [--mapa agents/herramientas/mapa-rutas.json] [--json]
 *
 * El mapa es un JSON `{ "moves": { "<ruta vieja>": "<ruta nueva>", ... } }` con rutas relativas al repo.
 * Las carpetas se mueven primero; los ficheros que viven dentro de una carpeta movida se renombran
 * despues (su ruta vieja se recalcula con la carpeta ya movida).
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, renameSync } from "node:fs";
import { join, relative, dirname, resolve, extname, sep } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ES_MODULO = !process.argv[1] || fileURLToPath(import.meta.url) !== process.argv[1];

const CODE = new Set([".ts", ".tsx", ".mts", ".js", ".mjs", ".cjs"]);

/**
 * Lista los ficheros del repo (relativos, con `/`).
 *
 * @param {string} raiz
 * @returns {string[]}
 */
export function listar(raiz) {
  const out = [];
  const recorrer = (dir) => {
    let inputs = [];
    try { inputs = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of inputs) {
      if (e.name === ".git") continue;
      const route = join(dir, e.name);
      if (e.isDirectory()) { recorrer(route); continue; }
      out.push(relative(raiz, route).split(sep).join("/"));
    }
  };
  recorrer(raiz);
  return out;
}

/**
 * Resuelve un especificador relativo a la ruta del fichero que lo importa.
 *
 * @param {string} routeFichero Ruta RELATIVA del que importa (la vieja).
 * @param {string} spec Especificador relativo.
 * @param {Set<string>} ficheros Ficheros que existen en el repo (rutas relativas).
 * @returns {string|null} La ruta relativa del destino, o `null` si no se puede resolver.
 */
export function resolver(routeFichero, spec, ficheros) {
  const base = dirname(routeFichero);
  const bruto = join(base, spec).split(sep).join("/");
  const candidatos = [bruto];
  // el front importa con extensión `.js` (lo que ve el navegador) aunque el fuente sea `.ts`
  if (bruto.endsWith(".js")) candidatos.push(bruto.replace(/\.js$/, ".ts"));
  if (!extname(bruto)) {
    for (const e of [".ts", ".tsx", ".mts", ".js", ".mjs", ".cjs", ".json"]) candidatos.push(bruto + e);
    for (const e of [".ts", ".tsx", ".js", ".mjs"]) candidatos.push(bruto + "/index" + e);
  }
  for (const c of candidatos) if (ficheros.has(c)) return c;
  return null;
}

/**
 * Normaliza un especificador relativo (con `./` al principio y sin separadores raros).
 *
 * @param {string} spec
 * @returns {string}
 */
export function normalizar(spec) {
  let s = spec.split(sep).join("/");
  if (!s.startsWith(".")) s = `./${s}`;
  return s;
}


/**
 * Mueve un fichero o carpeta: con `git mv` si lo versiona git; si no (fichero nuevo del agente), con `rename`.
 *
 * @param {string} viejo
 * @param {string} destino
 */
function mover(viejo, destino, raiz) {
  try {
    execFileSync("git", ["mv", viejo, destino], { cwd: raiz });
  } catch {
    renameSync(join(raiz, viejo), join(raiz, destino));
  }
}

if (!ES_MODULO) {
  const args = process.argv.slice(2);
  const iRaiz = args.indexOf("--raiz");
  const raiz = resolve(iRaiz >= 0 ? args[iRaiz + 1] : ".");
  const iMapa = args.indexOf("--mapa");
  const mapaPath = resolve(iMapa >= 0 ? args[iMapa + 1] : join(raiz, "agents/herramientas/mapa-rutas.json"));
  const mapa = JSON.parse(readFileSync(mapaPath, "utf8")).moves;
  const ficheros = new Set(listar(raiz));

  const onlyImports = args.includes("--solo-imports");
  // 1. las carpetas primero (una carpeta movida arrastra sus ficheros)
  const dirs = Object.keys(mapa).filter((k) => !ficheros.has(k));
  const files = Object.keys(mapa).filter((k) => ficheros.has(k));
  const movidos = [];
  for (const d of onlyImports ? [] : dirs) {
    const destino = mapa[d];
    if (!existsSync(join(raiz, d))) { console.log(`AVISO: no existe la carpeta ${d}`); continue; }
    mkdirSync(dirname(join(raiz, destino)), { recursive: true });
    mover(d, destino, raiz);
    movidos.push({ tipo: "carpeta", de: d, a: destino });
  }
  // 2. los ficheros: si su carpeta se movio, la ruta vieja se recalcula con la carpeta ya movida
  const pares = [];
  for (const [d, destino] of Object.entries(mapa)) {
    let viejo = d;
    for (const deDir of dirs) {
      if (d !== deDir && d.startsWith(`${deDir}/`)) viejo = mapa[deDir] + d.slice(deDir.length);
    }
    pares.push([viejo, destino]);
  }
  for (const [viejo, destino] of onlyImports ? [] : pares) {
    if (viejo === destino) continue;
    if (!existsSync(join(raiz, viejo))) { console.log(`AVISO: no existe ${viejo}`); continue; }
    mkdirSync(dirname(join(raiz, destino)), { recursive: true });
    mover(viejo, destino, raiz);
    movidos.push({ tipo: "fichero", de: viejo, a: destino });
  }

  // 3. reescribir los importadores: la ruta nueva del importador y la ruta nueva del importado
  const pares2 = pares;
  const newDe = (viejo) => {
    for (const [de, a] of pares2) {
      if (viejo === de) return a;
      if (viejo.startsWith(`${de}/`)) return a + viejo.slice(de.length);
    }
    return viejo;
  };
  const all = new Set([...ficheros]);
  let reescritos = 0;
  let cambios = [];
  for (const f of [...ficheros]) {
    if (!CODE.has(extname(f))) continue;
    const newF = newDe(f);
    const routeF = join(raiz, newF);
    if (!existsSync(routeF)) continue;
    const txt = readFileSync(routeF, "utf8");
    const antes = txt;
    const newTxt = txt.replace(/(from\s*|import\s*\(\s*|export\s+\*\s+from\s*)(["'])([^"']+)\2/g, (all, pre, q, spec) => {
      if (!spec.startsWith(".")) return all;
      const destinoViejo = resolver(f, spec, all);
      if (!destinoViejo) return all;
      const destinoNew = newDe(destinoViejo);
      let rel = relative(dirname(newF), destinoNew).split(sep).join("/");
      if (!rel.startsWith(".")) rel = `./${rel}`;
      // se conserva la extensión del especificador viejo (el front importa con `.js` aunque el fuente sea `.ts`)
      if (spec.endsWith(".js") && rel.endsWith(".ts")) rel = rel.replace(/\.ts$/, ".js");
      if (rel === spec) return all;
      reescritos++;
      return `${pre}${q}${rel}${q}`;
    });
    if (newTxt !== antes) {
      writeFileSync(routeF, newTxt);
      cambios.push(newF);
    }
  }

  const report = { movidos: movidos.length, ficheros: files.length, carpetas: dirs.length, imports: reescritos, ficherosTocados: cambios.length };
  console.log(JSON.stringify(report, null, 2));
  if (args.includes("--json")) {
    console.log(JSON.stringify({ ...informe, detalle: movidos }, null, 2));
  }
}
