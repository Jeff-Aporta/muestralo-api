#!/usr/bin/env node
// @ts-check
/**
 * `language-audit.mjs` — el detector de la convención de idioma del autor (11-dic-2026):
 * el CÓDIGO (ficheros, carpetas, identificadores, claves y tareas) en INGLÉS; los COMENTARIOS en ESPAÑOL.
 *
 * Lo que informa:
 *   (a) ficheros y carpetas con nombre en español;
 *   (b) identificadores EXPORTADOS con palabras del español;
 *   (c) comentarios escritos en inglés;
 *   (d) claves JSON de configuración y tareas (`deno.json` / `package.json`) en español.
 *
 * Uso:
 *   node agents/herramientas/language-audit.mjs                     # barre el repo del que cuelga
 *   node agents/herramientas/language-audit.mjs --raiz /ruta/repo
 *   node agents/herramientas/language-audit.mjs --json
 *
 * Salida: 0 si no hay nada en español; 1 si hay algo.
 *
 * Lo que NO mira (fuera de alcance de la ola de código):
 *   - las tablas y columnas de la base de datos (las migra la Ola 5 con su script);
 *   - los textos de cara al usuario (interfaz, correos, mensajes del bot): siguen en español;
 *   - `node_modules`, `dist`, `vendor`, los iconos descargados y las capturas.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join, relative, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { WORDS as PALABRAS } from "./language-dictionary.mjs";

const ES_MODULO = !process.argv[1] || fileURLToPath(import.meta.url) !== process.argv[1];

/** Carpetas que no se barren: generado, dependencias y archivos ajenos. */
const SALTAR = new Set([
  "node_modules", ".git", "dist", "vendor", "build", "coverage", ".deno", ".tmp", ".cache",
  "capturas", "iconify", "assets", "datos", "datos-prueba", "csat-evidencia", "_apartados",
  "WT", "out", "public-controllers.gen.json",
]);

/** Extensiones de código que se barren. */
const CODE = new Set([".ts", ".tsx", ".mts", ".js", ".mjs", ".cjs"]);

/**
 * Extensiones cuyo NOMBRE se audita. Los `.md` NO: el estándar del estudio los deja en español
 * (el nombre del `.md` describe el QUÉ) y solo se renombran los ficheros de código.
 */
const NAME_AUDITABLE = new Set([".ts", ".tsx", ".mts", ".js", ".mjs", ".cjs", ".json", ".scss", ".css", ".html", ".sh", ".ps1", ".yml", ".yaml", ".sql", ".txt"]);

/**
 * Carpetas cuya convención es fija (una skill = `SKILL.md`, una spec = `spec.md`, una vista = `index.html`):
 * su nombre en español es parte del estándar y no se audita.
 */
const CARPETAS_CONVENCION = /^(agents\/(skills|specs|runbooks|scripts|tests)\/[^/]+\/?|agents\/(herramientas|scripts|skills|specs|runbooks|tests)\/?|view\/[^/]+\/?|demo\/[^/]+\/?|\.github\/workflows\/?)$/;

/** Palabras inglesas que delatan un comentario en inglés. */
const WORDS_EN = /\b(the|and|with|from|this|that|when|where|while|not|but|for|are|was|were|been|being|have|has|had|will|would|should|could|uses?|used|using|returns?|return|create[sd]?|makes?|make|must|can|only|also|into|out|than|then|them|they|their|there|here|each|every|any|all|first|last|next|new|old|one|two|more|less|most|least|very|much|some|such|only|same|does|did|get|gets|set|sets|add|adds|remove|removes|list|lists|read|reads|write|writes|send|sends|value|values|key|keys|name|names|type|types|option|options|default|state|states|data|file|files|folder|folders|path|paths|case|cases|note|notes|step|steps|check|checks)\b/gi;

/**
 * Palabras funcionales del español: si el comentario trae una, es español aunque use palabras tecnicas.
 *
 * Sin esta lista el detector marca como ingles todo comentario que diga «check», «new» o «file», que en este
 * repositorio son palabras inglesas que el español tecnico tambien usa.
 */
const WORDS_ES = new Set([
  "de", "del", "la", "el", "los", "las", "un", "una", "unos", "unas", "que", "para", "con", "por", "sin",
  "se", "su", "sus", "al", "y", "o", "en", "es", "son", "esta", "este", "esto", "estos", "estas", "cuando",
  "como", "desde", "hasta", "sobre", "entre", "donde", "si", "no", "ya", "mas", "pero", "mi", "tu", "lo", "le",
  "les", "nos", "muy", "menos", "solo", "tambien", "siempre", "nunca", "cada", "todo", "toda", "todos", "todas",
  "otro", "otra", "tras", "segun", "mediante", "hacia", "durante", "mientras", "aunque", "porque", "entonces",
  "luego", "antes", "despues", "aqui", "alli", "ahora", "ser", "estar", "tener", "hacer", "decir", "poder",
  "todo", "mismo", "cada", "forma", "vez", "cosa", "tal", "vez", "pues", "queda", "quedan", "dar", "da", "va",
  "van", "ha", "han", "he", "sea", "sean", "asi", "sino", "solo", "algo", "nada", "todo", "cuanto", "cuantos",
]);

/**
 * ¿El comentario está escrito en inglés?
 *
 * Solo si NO trae ninguna palabra funcional del español: el español tecnico comparte palabras con el
 * ingles («check», «file», «new»), asi que la palabra inglesa suelta no delata nada.
 *
 * @param {string} comentario
 * @returns {boolean}
 */
export function commentInEnglish(comentario) {
  if (!comentario.trim()) return false;
  if (/[áéíóúñ¡¿]/i.test(comentario)) return false;
  const words = comentario.toLowerCase().match(/[a-záéíóúñ]+/g) ?? [];
  if (words.some((p) => WORDS_ES.has(p))) return false;
  const inglesas = comentario.match(WORDS_EN) ?? [];
  return inglesas.length >= 2;
}

/**
 * Divide un nombre (camelCase, PascalCase, snake_case, kebab-case) en sus palabras.
 *
 * @param {string} name
 * @returns {string[]}
 */
export function wordsOf(name) {
  return name
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
}

/**
 * ¿El nombre tiene alguna palabra del español del diccionario?
 *
 * Solo cuentan las palabras que SE TRADUCEN (las que ya son inglesas no se tocan).
 *
 * @param {string} name
 * @returns {string[]} Las palabras en español que tiene.
 */
export function wordsInSpanish(name) {
  return wordsOf(name).filter((p) => {
    const key = p.toLowerCase();
    return Object.hasOwn(PALABRAS, key) && PALABRAS[key] !== key;
  });
}

/**
 * Barre un repo y devuelve los hallazgos.
 *
 * @param {string} raiz
 * @returns {{ nombres: string[], exports: string[], comentarios: string[], claves: string[] }}
 */
/**
 * Las excepciones declaradas para el repo: lo que NO se renombra porque su nombre es un contrato
 * con otro repo (o un alias del periodo de gracia que se retira en la Ola 6).
 *
 * @param {string} raiz
 * @returns {{ nombres?: { ruta: string, motivo: string }[], claves?: { ruta: string, motivo: string }[], tareas?: { ruta: string, motivo: string }[], exports?: { ruta: string, motivo: string }[] }}
 */
export function excepciones(raiz) {
  try {
    const crudo = readFileSync(join(raiz, "agents", "herramientas", "language-exceptions.json"), "utf8");
    const datos = JSON.parse(crudo);
    return datos && typeof datos === "object" ? datos : {};
  } catch {
    return {};
  }
}

export function audit(root) {
  /** @type {{ nombres: string[], exports: string[], comentarios: string[], claves: string[] }} */
  const output = { names: [], exports: [], comentarios: [], keys: [] };
  const visitados = new Set();
  /** Las excepciones: lo que NO se renombra porque su nombre es un contrato con otro repo. */
  const exc = excepciones(root);
  const esExcepcion = (lista, rel) => (exc[lista === "nombres" ? "names" : lista === "claves" ? "keys" : lista === "tareas" ? "tasks" : "exports"] ?? []).some((e) => rel === e.path || rel.startsWith(`${e.path}/`));

  /** @param {string} dir */
  const walk = (dir) => {
    if (visitados.has(dir)) return;
    visitados.add(dir);
    let inputs = [];
    try { inputs = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of inputs) {
      if (e.name.startsWith(".") && e.name !== ".github") continue;
      const route = join(dir, e.name);
      const rel = relative(root, route).split("\\").join("/");
      if (e.isDirectory()) {
        if (SALTAR.has(e.name)) continue;
        if (!CARPETAS_CONVENCION.test(rel + "/") && wordsInSpanish(e.name).length && !esExcepcion("nombres", rel)) {
          output.names.push(`${rel}/  (carpeta)`);
        }
        walk(route);
        continue;
      }
      if (SALTAR.has(e.name)) continue;
      const ext = extname(e.name);
      // (a) nombre del fichero (solo los de código: los `.md` se quedan en español)
      if (NAME_AUDITABLE.has(ext) && wordsInSpanish(e.name).length && !esExcepcion("nombres", rel)) {
        output.names.push(`${rel}  (fichero)`);
      }
      if (!CODE.has(ext) && ext !== ".json") continue;
      let txt = "";
      try { txt = readFileSync(route, "utf8"); } catch { continue; }
      // (b) identificadores exportados
      if (CODE.has(ext)) {
        const re = /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|var|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g;
        let m;
        while ((m = re.exec(txt))) {
          const es = wordsInSpanish(m[1]);
          if (es.length && !esExcepcion("exports", rel)) output.exports.push(`${rel}: ${m[1]}  (${es.join(", ")})`);
        }
      }
      // (c) comentarios en inglés
      const lines = txt.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const idx = line.indexOf("//");
        if (idx < 0) continue;
        const comentario = line.slice(idx + 2);
        if (!comentario.trim()) continue;
        if (!commentInEnglish(comentario)) continue;
        output.comentarios.push(`${rel}:${i + 1}: ${comentario.trim().slice(0, 90)}`);
      }
      // (d) claves JSON y tareas
      if (ext === ".json") {
        let data;
        try { data = JSON.parse(txt); } catch { continue; }
        const walkKeys = (obj, prefix) => {
          if (!obj || typeof obj !== "object") return;
          for (const [k, v] of Object.entries(obj)) {
            const es = wordsInSpanish(k);
            const esTareaVieja = prefix === "tasks" && (exc.tasks ?? []).some((t) => t.path === rel);
            if (es.length && !esExcepcion("claves", rel) && !esTareaVieja && (prefix === "tasks" || prefix === "imports" || prefix === "")) {
              output.keys.push(`${rel}: ${prefix ? `${prefix}.` : ""}${k}  (${es.join(", ")})`);
            }
            if (v && typeof v === "object") walkKeys(v, prefix ? `${prefix}.${k}` : k);
          }
        };
        walkKeys(data, "");
      }
    }
  };
  walk(root);
  return output;
}

if (!ES_MODULO) {
  const args = process.argv.slice(2);
  const iRaiz = args.indexOf("--raiz");
  const root = iRaiz >= 0 ? args[iRaiz + 1] : join(fileURLToPath(import.meta.url), "..", "..", "..");
  const r = audit(root);
  const total = r.names.length + r.exports.length + r.comentarios.length + r.keys.length;
  if (args.includes("--json")) {
    console.log(JSON.stringify(r, null, 2));
  } else {
    console.log(`IDIOMA · ${root}`);
    console.log(`  nombres en español:   ${r.names.length}`);
    for (const x of r.names) console.log(`    - ${x}`);
    console.log(`  exports en español:    ${r.exports.length}`);
    for (const x of r.exports) console.log(`    - ${x}`);
    console.log(`  comentarios en inglés: ${r.comentarios.length}`);
    for (const x of r.comentarios) console.log(`    - ${x}`);
    console.log(`  claves/tareas ES:       ${r.keys.length}`);
    for (const x of r.keys) console.log(`    - ${x}`);
    console.log(`  TOTAL: ${total}`);
  }
  process.exit(total === 0 ? 0 : 1);
}
