#!/usr/bin/env node
// @ts-check
/**
 * `rename-identifiers.mjs` — renombra identificadores EXACTOS, solo en las posiciones de CODIGO.
 *
 * El codemod traduce palabra a palabra; esta herramienta es para los casos donde hace falta un nombre
 * exacto (el codemod choca con un nombre que ya existe, o la palabra tiene dos sentidos).
 *
 * Solo toca el codigo: los COMENTARIOS y las CADENAS se quedan como estan (los comentarios van en
 * español, y una cadena es a veces el dato de un contrato).
 *
 * Uso:
 *   node agents/herramientas/rename-identifiers.mjs --raiz . --mapa ids.json [--aplicar]
 */

import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join, relative, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mask } from "./language-codemod.mjs";

const ES_MODULO = !process.argv[1] || fileURLToPath(import.meta.url) !== process.argv[1];

const SALTAR = new Set(["node_modules", ".git", "dist", "vendor", "build", "coverage", ".deno", ".tmp", ".cache"]);
const CODE = new Set([".ts", ".tsx", ".mts", ".js", ".mjs", ".cjs"]);

/** Palabras reservadas de JavaScript: un identificador no puede renombrarse a una de ellas. */
const RESERVADAS = new Set([
  "break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete", "do", "else",
  "enum", "export", "extends", "false", "finally", "for", "function", "if", "implements", "import", "in",
  "instanceof", "interface", "let", "new", "null", "package", "private", "protected", "public", "return",
  "static", "super", "switch", "this", "throw", "true", "try", "typeof", "var", "void", "while", "with",
  "yield", "async", "await", "of", "get", "set", "from", "as", "type", "keyof", "infer", "is", "asserts",
  "override", "satisfies", "readonly", "declare", "abstract", "namespace", "module", "require", "exports",
]);

/**
 * Aplica el mapa a un texto: solo renombra en las posiciones de codigo.
 *
 * Los reemplazos se calculan TODOS primero y despues se reconstruye el texto: si se escribiera
 * sobre la marcha, un nombre mas corto dejaria huecos y romperia el fichero.
 *
 * @param {string} txt
 * @param {Record<string, string>} mapa
 * @returns {{ txt: string, cambios: number }}
 */
export function renombrar(txt, mapa) {
  const m = mask(txt);
  /** @type {{ inicio: number, fin: number, nuevo: string }[]} */
  const parches = [];
  for (const [viejo, created] of Object.entries(mapa)) {
    if (!viejo || !created || viejo === created) continue;
    if (RESERVADAS.has(created)) continue;
    const re = new RegExp(`(?<![\\w$])${viejo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w$])`, "g");
    let x;
    while ((x = re.exec(m))) {
      if (m.slice(x.index, x.index + viejo.length) !== viejo) continue;
      parches.push({ inicio: x.index, fin: x.index + viejo.length, nuevo: created });
    }
  }
  parches.sort((a, b) => a.inicio - b.inicio || b.fin - a.fin);
  // se descartan los parches que se solapan (el primero gana)
  const clean = [];
  let until = -1;
  for (const p of parches) {
    if (p.inicio < until) continue;
    clean.push(p);
    until = p.fin;
  }
  let output = "";
  let cursor = 0;
  for (const p of clean) {
    output += txt.slice(cursor, p.inicio) + p.nuevo;
    cursor = p.fin;
  }
  output += txt.slice(cursor);
  return { txt: output, cambios: clean.length };
}

if (!ES_MODULO) {
  const args = process.argv.slice(2);
  const raiz = resolve(args[args.indexOf("--raiz") + 1] ?? ".");
  const crudo = JSON.parse(readFileSync(resolve(args[args.indexOf("--mapa") + 1]), "utf8"));
  // El mapa puede ser plano (se aplica a todos los ficheros) o por fichero (la clave es el nombre).
  // Las claves cuyo valor NO es un objeto (una nota, por ejemplo) se ignoran.
  const base = crudo && typeof crudo === "object" && crudo.mapa && typeof crudo.mapa === "object" ? crudo.mapa : crudo;
  const porFichero = Object.values(base).some((v) => v && typeof v === "object" && !Array.isArray(v));
  const global_ = porFichero ? {} : base;
  const porName = porFichero ? base : {};
  /** @type {string[]} */
  const ficheros = [];
  const recorrer = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (SALTAR.has(e.name)) continue;
      const route = join(dir, e.name);
      if (e.isDirectory()) recorrer(route);
      else if (CODE.has(extname(e.name))) ficheros.push(route);
    }
  };
  recorrer(raiz);
  let tocados = 0;
  let cambios = 0;
  for (const f of ficheros) {
    const rel = relative(raiz, f).split("\\").join("/");
    const name = rel.slice(rel.lastIndexOf("/") + 1);
    const mapa = { ...global_, ...(porName[name] ?? porName[rel] ?? {}) };
    if (!Object.keys(mapa).length) continue;
    const txt = readFileSync(f, "utf8");
    const r = renombrar(txt, mapa);
    if (!r.cambios) continue;
    if (args.includes("--aplicar")) writeFileSync(f, r.txt);
    tocados++;
    cambios += r.cambios;
    console.log(`${rel}: ${r.cambios}`);
  }
  console.log(`ficheros: ${tocados}; cambios: ${cambios}`);
}
