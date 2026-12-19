#!/usr/bin/env node
// @ts-check
/**
 * `alias-tags.mjs` — deja el ALIAS `@deprecated` de los tags que se renombraron.
 *
 * Un tag de un web component (`<crm-contactos>`) es SUPERFICIE PUBLICA: otra app lo puede usar
 * en su HTML. Al renombrarlo a ingles (`<crm-contacts>`) el tag viejo debe seguir funcionando
 * durante el periodo de gracia (dos olas), asi que se registra una clase que extiende la nueva.
 *
 * El alias se retira en la Ola 6 (limpieza de alias), con aviso al autor.
 *
 * Uso:
 *   node agents/herramientas/alias-tags.mjs --raiz . --mapa agents/herramientas/tag-map.json [--aplicar]
 */

import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join, relative, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ES_MODULO = !process.argv[1] || fileURLToPath(import.meta.url) !== process.argv[1];

/** Carpetas que no se barren. */
const SALTAR = new Set(["node_modules", ".git", "dist", "vendor", "build", "coverage", ".tmp", ".cache"]);

/** Aviso que lleva el alias (el plan de idioma: dos olas y aviso al autor). */
const AVISO = "migración de idioma, 11-dic-2026";

/**
 * Busca el fichero que declara un tag (`static tag = 'crm-contactos'`) y devuelve su ruta y la clase.
 *
 * @param {string} raiz
 * @param {string} tag
 * @returns {{ file: string, class: string } | null}
 */
export function fileOfTag(raiz, tag) {
  /** @type {string | null} */
  let file = null;
  /** @type {string | null} */
  let klass = null;
  const walk = (dir) => {
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith(".") && e.name !== ".github") continue;
      const path = join(dir, e.name);
      if (e.isDirectory()) {
        if (SALTAR.has(e.name)) continue;
        walk(path);
        continue;
      }
      if (![".ts", ".mts", ".js", ".mjs"].includes(extname(e.name))) continue;
      const txt = readFileSync(path, "utf8");
      if (!txt.includes(`static tag = '${tag}'`) && !txt.includes(`static tag = "${tag}"`)) continue;
      const m = /define\(\s*([A-Za-z_$][\w$]*)\s*\)/.exec(txt);
      if (m) {
        file = path;
        klass = m[1];
      }
    }
  };
  walk(raiz);
  if (!file || !klass) return null;
  return { file, class: klass };
}

/**
 * Escribe el alias `@deprecated` en el fichero del componente (si no esta ya).
 *
 * @param {string} raiz
 * @param {string} oldTag
 * @param {string} newTag
 * @returns {{ file: string, class: string } | null} Lo que se ha tocado.
 */
export function putAlias(raiz, oldTag, newTag) {
  const info = fileOfTag(raiz, newTag);
  if (!info) return null;
  const txt = readFileSync(info.file, "utf8");
  if (txt.includes(`'${oldTag}'`)) return info;
  const block = [
    "",
    "/**",
    ` * @deprecated Renombrado a \`${newTag}\` (${AVISO}).`,
    " * Se retira en la Ola 6 (limpieza de alias). No usar en codigo nuevo.",
    " */",
    // @iswc-ok: el alias extiende la clase del componente del kit y solo cambia el nombre del tag.
    `customElements.define('${oldTag}', class extends ${info.class} {});`,
    "",
  ].join("\n");
  writeFileSync(info.file, txt.replace(/\n*$/, "\n") + block);
  return info;
}

if (!ES_MODULO) {
  const args = process.argv.slice(2);
  const iRaiz = args.indexOf("--raiz");
  const raiz = resolve(iRaiz >= 0 ? args[iRaiz + 1] : ".");
  const iMapa = args.indexOf("--mapa");
  const mapaPath = resolve(iMapa >= 0 ? args[iMapa + 1] : join(raiz, "agents/herramientas/tag-map.json"));
  const mapa = JSON.parse(readFileSync(mapaPath, "utf8"));
  const pares = Array.isArray(mapa) ? mapa : Object.entries(mapa);
  let tocados = 0;
  const faltan = [];
  for (const [oldTag, newTag] of pares) {
    if (!args.includes("--aplicar")) {
      const info = fileOfTag(raiz, newTag);
      console.log(`${oldTag} -> ${newTag}: ${info ? relative(raiz, info.file) : "NO ENCONTRADO"}`);
      continue;
    }
    const info = putAlias(raiz, oldTag, newTag);
    if (info) {
      tocados++;
      console.log(`alias ${oldTag} -> ${newTag} en ${relative(raiz, info.file)}`);
    } else {
      faltan.push(`${oldTag} -> ${newTag}`);
    }
  }
  if (args.includes("--aplicar")) console.log(`aliases puestos: ${tocados}; sin componente: ${faltan.length}`);
}
