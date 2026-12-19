#!/usr/bin/env node
// @ts-check
/**
 * `language-codemod.mjs` — el codemod de la ola de idioma: pasa el CÓDIGO a inglés sin tocar la
 * BASE DE DATOS ni los textos de cara al usuario.
 *
 * Qué hace, en este orden:
 *   1. **Ficheros y carpetas**: aplica el mapa de rutas (`route-map.json`) con `git mv` y reescribe
 *      los importadores que apuntan a las rutas viejas (eso lo hace `move-routes.mjs`).
 *   2. **Identificadores**: renombra las DECLARACIONES cuyo nombre tiene palabras del español
 *      (funciones, clases, tipos, constantes, variables y parámetros), usando el diccionario.
 *      Los nombres de PROPIEDAD no se tocan (son la forma del dato: columna de la base, clave de un
 *      JSON, miembro de un tipo): ahí el nombre es CONTRATO, no código.
 *   3. **Tareas y claves**: renombra las tareas de `deno.json`/`package.json` que estén en español y
 *      deja la tarea vieja como alias `@deprecated`.
 *
 * Las reglas de posición (lo que hace que el código siga compilando):
 *   - `x.y` y `x?.y`: `y` es una propiedad: NO se renombra.
 *   - `{ clave: valor }` y `interface X { clave: string }`: `clave` es la FORMA del dato: NO se renombra.
 *   - `{ valor }` (abreviado) y `const { valor } = dato`: el nombre local se renombra y la clave se
 *     conserva: `{ clave: valorNuevo }` / `const { clave: valorNuevo } = dato`.
 *   - `import { a } from "x"`: `a` es el NOMBRE EXPORTADO: se renombra con el mismo diccionario.
 *   - `import { a as b } from "x"`: se renombra `a` (el exportado) y `b` se queda (es local).
 *   - Una palabra RESERVADA de JavaScript o TypeScript nunca se renombra.
 *
 * Lo que NO hace (fuera de alcance de la ola de código):
 *   - tablas y columnas de la base de datos (las migra la Ola 5 con su script);
 *   - rutas HTTP (la Ola 6 las duplica con periodo de gracia);
 *   - textos de interfaz, correos y mensajes del bot: siguen en español.
 *
 * Uso:
 *   node agents/herramientas/language-codemod.mjs --raiz . [--json]
 *   node agents/herramientas/language-codemod.mjs --raiz . --aplicar [--excepciones excepciones.json]
 */

import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join, relative, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WORDS as DICT } from "./language-dictionary.mjs";

/**
 * Identificadores EXACTOS con su nombre en ingles. Mandan sobre la traduccion palabra a palabra.
 *
 * Son los casos en que la palabra a palabra deja un nombre raro o untrue: un orden de palabras que
 * en español es natural y en inglés no, o dos palabras que significan cosas distintas según el
 * identificador (`registro` es el REGISTRO GENERAL en unos sitios y un LOG en otros).
 *
 * @type {Record<string, string>}
 */
export const IDENTIFICADORES = {
  definicionesDe: "definitionsOf",
  rutasGenericas: "genericRoutes",
  OpcionesRutas: "RouteOptions",
  registrar: "register",
  registro: "registry",
  registros: "registries",
  rutaSecretos: "secretsPath",
  rutaSqlite: "sqlitePath",
  rutasRoot: "rootPaths",
  RutasRoot: "RootPaths",
  RutaApp: "AppRoot",
  carpetaDeApp: "appFolder",
  configModoBase: "baseModeConfig",
  hayArchivoDeApp: "hasAppFile",
  NOMBRES_ARCHIVO_APP: "APP_FILE_NAMES",
  definition: "definition",
};

const ES_MODULO = !process.argv[1] || fileURLToPath(import.meta.url) !== process.argv[1];

/** Carpetas que no se tocan. */
const SALTAR = new Set([
  "node_modules", ".git", "dist", "vendor", "build", "coverage", ".deno", ".tmp", ".cache",
  "capturas", "iconify", "assets", "datos", "datos-prueba", "csat-evidencia", "out",
]);

const CODE = new Set([".ts", ".tsx", ".mts", ".js", ".mjs", ".cjs"]);

/** El codemod no se renombra a si mismo (mientras corre, se quedaria a medias). */
const SALTAR_FICHEROS = new Set([
  "agents/herramientas/language-codemod.mjs",
  "agents/herramientas/reimports.mjs",
  "agents/herramientas/restore-base.mjs",
  "agents/herramientas/check-imports.mjs",
]);

/**
 * Palabras que NO pueden ser identificadores (reservadas de JavaScript y de TypeScript).
 * Renombrar a una de ellas rompe el fichero, asi que el codemod las respeta.
 */
export const RESERVED = new Set([
  "break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete", "do",
  "else", "enum", "export", "extends", "false", "finally", "for", "function", "if", "implements",
  "import", "in", "instanceof", "interface", "let", "new", "null", "package", "private", "protected",
  "public", "return", "static", "super", "switch", "this", "throw", "true", "try", "typeof", "var",
  "void", "while", "with", "yield", "async", "await", "of", "get", "set", "abstract", "declare",
  "readonly", "satisfies", "keyof", "infer", "is", "asserts", "override", "accessor", "using",
  "any", "unknown", "never", "boolean", "number", "string", "symbol", "object", "bigint", "arguments",
  "eval", "undefined", "NaN", "Infinity",
]);

/**
 * Divide un identificador en sus palabras (camelCase, PascalCase, snake_case, SCREAMING_SNAKE).
 *
 * @param {string} id
 * @returns {string[]}
 */
export function wordsOf(id) {
  if (/^[A-Z0-9_]+$/.test(id)) return id.split("_").filter(Boolean);
  return id.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").split(/[^A-Za-z0-9]+/).filter(Boolean);
}

/**
 * Traduce un identificador con el diccionario. Devuelve el MISMO nombre si no hay nada que traducir.
 *
 * @param {string} id
 * @returns {string}
 */
export function translate(id) {
  // Un identificador EXACTO puede tener su propio nombre en ingles: manda sobre la traduccion por
  // palabra (que a veces deja un nombre raro: `rutasGenericas` -> `routesGeneric`).
  if (Object.hasOwn(IDENTIFICADORES, id)) return IDENTIFICADORES[id];
  const parts = wordsOf(id);
  if (!parts.length) return id;
  const traduce = parts.map((p) => (Object.hasOwn(DICT, p.toLowerCase()) ? DICT[p.toLowerCase()] : p));
  // La comparacion es SIN mayusculas: `__CHAT_DB__` no tiene que perder sus guiones bajos.
  if (traduce.every((p, i) => p.toLowerCase() === parts[i].toLowerCase())) return id;
  if (/^[A-Z0-9_]+$/.test(id)) return traduce.join("_").toUpperCase();
  if (id.includes("_")) return traduce.join("_");
  if (/^[A-Z]/.test(id)) return traduce.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join("");
  const camel = traduce.map((p, i) => (i === 0 ? p.toLowerCase() : p.charAt(0).toUpperCase() + p.slice(1))).join("");
  return camel.charAt(0).toLowerCase() + camel.slice(1);
}

/**
 * Enmascara un fichero de codigo: las CADENAS y los COMENTARIOS se sustituyen por espacios (con la
 * misma longitud, para no mover las posiciones). Lo que queda es codigo, y las interpolaciones de las
 * plantillas (`` `${...}` ``) siguen siendo codigo.
 *
 * @param {string} txt
 * @returns {string} El texto enmascarado.
 */
export function mask(txt) {
  const out = txt.split("");
  const tapar = (a, b) => { for (let k = a; k < b && k < out.length; k++) if (out[k] !== "\n") out[k] = " "; };
  /** ¿En esta posicion el `/` abre una EXPRESION REGULAR? (no una division) */
  const esRegex = (pos) => !/[A-Za-z0-9_$)\]}]\s*$/.test(txt.slice(Math.max(0, pos - 12), pos));
  /** Salta una expresion regular desde su `/` de apertura. */
  const saltaRegex = (pos) => {
    let j = pos + 1;
    let enClase = false;
    while (j < txt.length) {
      if (txt[j] === "\\") { j += 2; continue; }
      if (txt[j] === "[") enClase = true;
      else if (txt[j] === "]") enClase = false;
      else if (txt[j] === "/" && !enClase) { j++; break; }
      else if (txt[j] === "\n") break;
      j++;
    }
    return j;
  };
  let i = 0;
  while (i < txt.length) {
    const c = txt[i];
    if (c === "/" && txt[i + 1] === "/") {
      let j = txt.indexOf("\n", i);
      if (j < 0) j = txt.length;
      tapar(i, j);
      i = j;
      continue;
    }
    if (c === "/" && txt[i + 1] === "*") {
      let j = txt.indexOf("*/", i + 2);
      j = j < 0 ? txt.length : j + 2;
      tapar(i, j);
      i = j;
      continue;
    }
    if (c === "/" && esRegex(i)) {
      const j = saltaRegex(i);
      tapar(i, j);
      i = j;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < txt.length) {
        if (txt[j] === "\\") { j += 2; continue; }
        if (txt[j] === c) { j++; break; }
        if (txt[j] === "\n") break;
        j++;
      }
      tapar(i, j);
      i = j;
      continue;
    }
    if (c === "`") {
      let j = i + 1;
      /** @type {Array<[number, number]>} */
      const interp = [];
      while (j < txt.length) {
        if (txt[j] === "\\") { j += 2; continue; }
        if (txt[j] === "`") { j++; break; }
        if (txt[j] === "$" && txt[j + 1] === "{") {
          const end = endInterpolation(txt, j + 2);
          if (end < 0) { j = txt.length; break; }
          // `ini` es el `$` y `fin` el indice de la `}`: las dos llaves son CODIGO y se dejan a la vista
          interp.push([j, end]);
          j = end + 1;
          continue;
        }
        j++;
      }
      let pos = i;
      for (const [ini, end] of interp) {
        tapar(pos, ini);
        // dentro de la interpolacion hay MAS codigo (y sus cadenas): se vuelve a enmascarar
        const inside = mask(txt.slice(ini + 2, end));
        for (let k = 0; k < end - ini - 2 && k < inside.length; k++) out[ini + 2 + k] = inside[k];
        pos = end + 1;
      }
      tapar(pos, j);
      i = j;
      continue;
    }
    i++;
  }
  const final = out.join("");
  if (!squareBrackets(final)) {
    console.error(`AVISO: la mascara deja las llaves descuadradas en ${final.slice(0, 40)}...`);
  }
  return final;
}

/**
 * ¿Las llaves del texto enmascarado estan cuadradas? Si no, el analisis de grupos se garbage.
 *
 * @param {string} txt
 * @returns {boolean}
 */
export function squareBrackets(txt) {
  const levels = { "{": 0, "[": 0, "(": 0 };
  const cierre = { "}": "{", "]": "[", ")": "(" };
  for (const c of txt) {
    if (c in levels) levels[c]++;
    else if (c in cierre) {
      levels[cierre[c]]--;
      if (levels[cierre[c]] < 0) return false;
    }
  }
  return Object.values(levels).every((n) => n === 0);
}

/**
 * Fin de una INTERPOLACION de plantilla (`${ ... }`): devuelve el indice de la `}` que la cierra
 * (o -1 si no se encuentra). Dentro hay cadenas, plantillas y expresiones regulares: cada una se
 * salta entera, para no perder el cierre real.
 *
 * @param {string} txt
 * @param {number} inicio indice justo despues de `${`
 * @returns {number}
 */
export function endInterpolation(txt, start) {
  const esRegex = (pos) => !/[A-Za-z0-9_$)\]}]\s*$/.test(txt.slice(Math.max(0, pos - 12), pos));
  let level = 1;
  let k = start;
  while (k < txt.length) {
    const ch = txt[k];
    if (ch === "\\") { k += 2; continue; }
    if (ch === "{") { level++; k++; continue; }
    if (ch === "}") { level--; if (level === 0) return k; k++; continue; }
    if (ch === '"' || ch === "'") {
      const q = ch;
      k++;
      while (k < txt.length) {
        if (txt[k] === "\\") { k += 2; continue; }
        if (txt[k] === q) { k++; break; }
        if (txt[k] === "\n") break;
        k++;
      }
      continue;
    }
    if (ch === "`") {
      // una PLANTILLA dentro de la interpolacion: se recorre con sus propias interpolaciones
      k++;
      while (k < txt.length) {
        if (txt[k] === "\\") { k += 2; continue; }
        if (txt[k] === "`") { k++; break; }
        if (txt[k] === "$" && txt[k + 1] === "{") {
          const f = endInterpolation(txt, k + 2);
          if (f < 0) { k = txt.length; break; }
          k = f + 1;
          continue;
        }
        k++;
      }
      continue;
    }
    if (ch === "/" && esRegex(k)) {
      let z = k + 1;
      let enClase = false;
      while (z < txt.length) {
        if (txt[z] === "\\") { z += 2; continue; }
        if (txt[z] === "[") enClase = true;
        else if (txt[z] === "]") enClase = false;
        else if (txt[z] === "/" && !enClase) { z++; break; }
        else if (txt[z] === "\n") break;
        z++;
      }
      k = z;
      continue;
    }
    k++;
  }
  return -1;
}

/**
 * ¿La `{` de esta posicion abre el CUERPO de un tipo (clase, interface, type, enum)?
 *
 * En esos cuerpos los miembros son la FORMA del dato (como las claves de un objeto): no se
 * renombran, para que la clase y su interface sigan casando.
 *
 * @param {string} masked
 * @param {number} i
 * @returns {boolean}
 */
export function isTypeBody(masked, i) {
  const before = masked.slice(Math.max(0, i - 200), i);
  if (/\b(class|interface|enum|namespace)\s+[A-Za-z_$][\w$]*(\s+extends\s+[A-Za-z_$][\w$]*)?\s*$/.test(before)) return true;
  if (/\btype\s+[A-Za-z_$][\w$]*\s*=\s*$/.test(before)) return true;
  if (/\b(implements|extends)\s+[A-Za-z_$][\w$]*(\s*,\s*[A-Za-z_$][\w$]*)*\s*$/.test(before)) return true;
  return false;
}

/**
 * ¿El `{` de esta posicion abre un OBJETO (literal o cuerpo de tipo) o un BLOQUE de codigo?
 *
 * La diferencia decide si `clave:` es la forma del dato (no se renombra) o una etiqueta.
 *
 * @param {string} masked Texto enmascarado.
 * @param {number} i Posicion de la llave.
 * @returns {boolean}
 */
export function isObjectLike(masked, i) {
  let a = i - 1;
  while (a >= 0 && /\s/.test(masked[a])) a--;
  if (a < 0) return true;
  const ch = masked[a];
  if (ch === ")" || ch === ";" || ch === "{" || ch === "}") return false;
  if (ch === ">" && a >= 1 && masked[a - 1] === "=") {
    // `as () => { a: string }`: el cuerpo de un TIPO (no un bloque de codigo)
    const before = masked.slice(Math.max(0, a - 200), a + 1);
    if (/\bas\s*(?:<[^<>]*>\s*)?\([^()]*\)\s*=>\s*$/.test(before)) return true;
    if (/\bsatisfies\s*(?:<[^<>]*>\s*)?\([^()]*\)\s*=>\s*$/.test(before)) return true;
    return false;
  }
  // `Promise<{ a: string }>`: el tipo literal de un generico
  if (ch === "<") return true;
  if (ch === "=" || ch === "(" || ch === "," || ch === "[") return true;
  if (ch === ":") {
    // `case 'x': { ... }` es un BLOQUE; `f(): { a: string }` es un tipo literal
    const before = masked.slice(Math.max(0, a - 240), a);
    const fromIndex = Math.max(before.lastIndexOf(";"), before.lastIndexOf("{"), before.lastIndexOf("}"));
    const chunk = before.slice(fromIndex + 1);
    if (/\bcase\b/.test(chunk) || /\bdefault\b/.test(chunk)) return false;
    return true;
  }
  // tipo literal dentro de un generico, de una union o de una interseccion
  if (ch === "<" || ch === "&" || ch === "|") return true;
  // literal en un ternario: `cond ? { a: 1 } : { b: 2 }`
  if (ch === "?") return true;
  // palabra justo antes de la llave
  let b = a;
  while (b >= 0 && /[\w$]/.test(masked[b])) b--;
  const word = masked.slice(b + 1, a + 1);
  // desestructuracion (`const { a } = dato`), literal devuelto (`return { a }`) o asercion (`as { a: 1 }`)
  if (["const", "let", "var", "return", "yield", "throw", "await", "as", "satisfies", "readonly", "declare"].includes(word)) return true;
  // cuerpo de tipo o de clase: `interface X {`, `class X {`, `enum X {`
  let c = b;
  while (c >= 0 && /\s/.test(masked[c])) c--;
  let d = c;
  while (d >= 0 && /[\w$]/.test(masked[d])) d--;
  const previa = masked.slice(d + 1, c + 1);
  if (["interface", "class", "enum", "namespace", "type", "implements", "extends"].includes(previa)) return true;
  return false;
}

/**
 * Analiza un fichero: enmascara, encuentra los identificadores y dice en que grupo esta cada uno.
 *
 * @param {string} txt
 * @returns {{ masked: string, ids: Array<{ id: string, ini: number, fin: number, grupo: { tipo: string, objeto: boolean, ini: number } | null }> }}
 */
export function analyze(txt) {
  const masked = mask(txt);
  /** @type {Array<{ tipo: string, objeto: boolean, clase: boolean, ini: number, fin: number }>} */
  const pila = [];
  /** @type {Array<{ tipo: string, objeto: boolean, clase: boolean, ini: number, fin: number, dinamico?: boolean }>} */
  const groups = [];
  /** @type {Array<{ id: string, ini: number, fin: number, grupo: { tipo: string, objeto: boolean, clase: boolean, ini: number } | null }>} */
  const ids = [];
  let i = 0;
  while (i < masked.length) {
    const c = masked[i];
    if (c === "(" || c === "[" || c === "{") {
      const kind = c === "(" ? "()" : c === "[" ? "[]" : "{}";
      const group = {
        kind,
        object: c === "{" ? isObjectLike(masked, i) : false,
        clase: c === "{" ? isTypeBody(masked, i) : false,
        ini: i,
        end: -1,
      };
      pila.push(group);
      groups.push(group);
      i++;
      continue;
    }
    if (c === ")" || c === "]" || c === "}") {
      const closed = pila.pop();
      if (closed && c === "}") closed.end = i;
      i++;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i;
      while (j < masked.length && /[\w$]/.test(masked[j])) j++;
      ids.push({ id: masked.slice(i, j), ini: i, end: j, group: pila.length ? pila[pila.length - 1] : null });
      i = j;
      continue;
    }
    i++;
  }
  // `const { x } = await import("./local.ts")`: los nombres son EXPORTES de este repo: se renombran.
  for (const g of groups) {
    if (g.kind !== "{}" || g.end < 0) continue;
    const queue = txt.slice(g.end + 1, g.end + 80);
    if (/^\s*=\s*await\s+import\(\s*["']\./.test(queue)) g.dinamico = true;
  }
  for (const id of ids) {
    if (id.group && id.group.dinamico) id.dinamico = true;
  }
  // `import * as X from "./local.ts"`: los `X.algo` son EXPORTES de este repo: se renombran.
  const namespaces = new Set();
  const re = /\bimport\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s*(["'])([^"']+)\2/g;
  let m;
  while ((m = re.exec(txt))) {
    if (m[3].startsWith(".")) namespaces.add(m[1]);
  }
  // `const ns = await import("./local.ts")`: tambien es un namespace de este repo
  const re2 = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*await\s+import\s*\(\s*(["'])([^"']+)\2\s*\)/g;
  while ((m = re2.exec(txt))) {
    if (m[3].startsWith(".")) namespaces.add(m[1]);
  }
  return { masked, ids, namespaces };
}

/**
 * Los grupos `{...}` que pertenecen a una clausula `import`/`export`: ahi los nombres son EXPORTADOS.
 *
 * @param {string} masked Texto enmascarado.
 * @param {string} orig Texto ORIGINAL (el modulo importado se lee sin enmascarar).
 * @returns {Map<number, { relativo: boolean }>} Llave de apertura y si el modulo es de este repo.
 */
export function clauses(masked, orig) {
  /** @type {Map<number, { relativo: boolean }>} */
  const keys = new Map();
  const re = /\b(import|export)\s+(?:type\s+)?\{|\bimport\s+[A-Za-z_$][\w$]*\s*,\s*\{/g;
  let m;
  while ((m = re.exec(masked))) {
    const esExport = m[1] === "export";
    const abre = m[0].lastIndexOf("{") + m.index;
    let level = 0;
    let cierra = -1;
    for (let k = abre; k < masked.length; k++) {
      if (masked[k] === "{") level++;
      else if (masked[k] === "}") {
        level--;
        if (level === 0) { cierra = k; break; }
      }
    }
    // el modulo importado va despues: `from "..."`. Si es RELATIVO, el modulo es de este repo
    // y su nombre exportado tambien se renombra; si no, el nombre es de otro repo (no se toca).
    const queue = orig.slice(cierra + 1, cierra + 300);
    const mm = /from\s*(["'])([^"']+)\1/.exec(queue);
    // `export { X }` SIN `from` es un nombre de ESTE repo: se renombra.
    const relativo = mm ? mm[2].startsWith(".") : esExport;
    keys.set(abre, { relativo });
  }
  return keys;
}

/**
 * ¿El identificador es el nombre de un METODO (`{ metodo() {} }` o `f(a: T): void` en un tipo)?
 *
 * El nombre del metodo es parte de la forma del dato: no se renombra (igual que una clave).
 *
 * @param {string} masked
 * @param {{ ini: number, fin: number }} id
 * @returns {boolean}
 */
export function isMethod(masked, id) {
  // solo en posicion de miembro: `{ metodo() {} }`, `interface X { f(): void }`
  let a = id.ini - 1;
  while (a >= 0 && /\s/.test(masked[a])) a--;
  const prev = a >= 0 ? masked[a] : "";
  if (prev !== "{" && prev !== "," && prev !== ";") return false;
  let b = id.end;
  while (b < masked.length && /\s/.test(masked[b])) b++;
  if (masked[b] !== "(") return false;
  let level = 0;
  for (let k = b; k < masked.length; k++) {
    if (masked[k] === "(") level++;
    else if (masked[k] === ")") {
      level--;
      if (level === 0) {
        let d = k + 1;
        while (d < masked.length && /\s/.test(masked[d])) d++;
        return masked[d] === "{" || masked[d] === ":";
      }
    }
  }
  return false;
}

/**
 * ¿El identificador es `X.algo` donde `X` es un `import * as X` de ESTE repo?
 *
 * En ese caso `algo` es un EXPORT de este repo y se renombra como el export.
 *
 * @param {string} masked
 * @param {{ ini: number }} id
 * @param {Set<string>} namespaces
 * @returns {boolean}
 */
export function isNamespaceAccess(masked, id, namespaces) {
  if (!namespaces || !namespaces.size) return false;
  let a = id.ini - 1;
  while (a >= 0 && /\s/.test(masked[a])) a--;
  if (a < 0 || masked[a] !== ".") return false;
  let b = a - 1;
  while (b >= 0 && /\s/.test(masked[b])) b--;
  let ini = b;
  while (ini >= 0 && /[\w$]/.test(masked[ini])) ini--;
  return namespaces.has(masked.slice(ini + 1, b + 1));
}

/**
 * ¿El identificador es el NOMBRE de una propiedad (`x.nombre`)? Entonces no se renombra.
 *
 * @param {string} masked
 * @param {{ ini: number }} id
 * @returns {boolean}
 */
export function isPropertyAccess(masked, id) {
  let a = id.ini - 1;
  while (a >= 0 && /\s/.test(masked[a])) a--;
  if (a < 0 || masked[a] !== ".") return false;
  // el spread (`...obj`) NO es un acceso a propiedad
  if (a >= 1 && masked[a - 1] === ".") return false;
  return true;
}

/**
 * ¿El identificador es una CLAVE (la forma del dato), el VALOR de una clave, una abreviada o suelta?
 *
 * @param {string} masked
 * @param {{ ini: number, fin: number }} id
 * @returns {"clave" | "valor" | "abreviada" | "suelto"}
 */
export function position(masked, id, group) {
  let a = id.ini - 1;
  while (a >= 0 && /\s/.test(masked[a])) a--;
  // los MODIFICADORES van delante del miembro (`async subir()`, `static tag`): el miembro
  // sigue estando en la posicion de miembro, no en la de una llamada.
  const MODIFICADORES = ["async", "static", "get", "set", "readonly", "override", "public", "private", "protected", "declare", "abstract"];
  let endMod = a + 1;
  while (endMod > 0 && /[\w$]/.test(masked[endMod - 1])) endMod--;
  const mod = masked.slice(endMod, a + 1);
  let iniDecl = id.ini;
  if (MODIFICADORES.includes(mod)) {
    iniDecl = endMod;
    a = endMod - 1;
    while (a >= 0 && /\s/.test(masked[a])) a--;
  }
  const prev = a >= 0 ? masked[a] : "";
  // un miembro privado (`#nombre`) es codigo: se renombra siempre
  if (prev === "#") return "suelto";
  // en el CUERPO de un tipo (clase, interface, type, enum) el miembro es la forma del dato:
  // no se renombra, para que la clase y su interface sigan casando.
  if (group && group.clase) {
    const after = masked.slice(id.end);
    const esMiembro = /^(\s*\??\s*[:=(;])/.test(after) || /^\s*\(/.test(after);
    const line = masked.slice(Math.max(0, iniDecl - 200), iniDecl).split("\n").pop() ?? "";
    const inPosition = prev === "{" || prev === "," || prev === ";" || a < 0 || /^[\s]*$/.test(line);
    if (esMiembro && inPosition) return "clave";
  }
  let b = id.end;
  while (b < masked.length && /\s/.test(masked[b])) b++;
  // el valor de una clave (`{ clave: valor }`): el valor se renombra, la clave no
  if (prev === ":") return "valor";
  // la rama de un ternario (`cond ? valor : otro`): es un VALOR, no una clave
  if (prev === "?") return "valor";
  // la clave o el miembro: `clave: Tipo`, `clave?: Tipo`, `metodo(...)`.
  // Solo es CLAVE si el nombre va en posicion de miembro (`{ a: 1 }`, `interface X { a: string }`).
  // Una anotacion de tipo (`const a: Tipo = ...`) es una DECLARACION: el nombre se renombra.
  let c = b;
  if (masked[c] === "?" || masked[c] === "!") c++;
  if (masked[c] === ":" && (prev === "{" || prev === "," || prev === ";")) return "clave";
  // desestructuracion con valor por defecto (`{ clave = 1 }`): la clave es la forma del dato.
  // Solo dentro de un patron (`{ a = 1 }`, `[a = 1]`); una asignacion normal (`const a = ...`) NO lo es.
  if (masked[b] === "=" && (prev === "{" || prev === "," || prev === "[")) return "porDefecto";
  // metodo: `{ metodo() {} }` o `interface X { f(): void }`. Solo en posicion de miembro:
  // una llamada (`f(x)`) no es un metodo. Un miembro puede empezar la linea.
  let lineStart = id.ini - 1;
  while (lineStart >= 0 && (masked[lineStart] === " " || masked[lineStart] === "\t")) lineStart--;
  const isLineStart = lineStart < 0 || masked[lineStart] === "\n";
  if (masked[c] === "(" && (prev === "{" || prev === "," || prev === ";" || isLineStart)) return "clave";
  // abreviada: la propiedad va sola (`{ a, b }`), no es una llamada (`{ f(a) }`)
  if ((masked[b] === "," || masked[b] === "}") && (prev === "{" || prev === ",")) return "abreviada";
  return "suelto";
}

/**
 * Renombra los identificadores de un texto con el mapa dado.
 *
 * @param {string} txt
 * @param {Map<string, string>} mapa
 * @returns {{ txt: string, cambios: number, omitidos: string[] }}
 */
export function rename(txt, mapa) {
  const { masked, ids, namespaces } = analyze(txt);
  const clauseKeys = clauses(masked, txt);
  // 1.decision por nombre: si el nombre nuevo ya esta ENLAZADO en el fichero, no se renombra.
  // Solo cuentan los ENLACES (variables, funciones, parametros): una clave de objeto (`name:`) no
  // choca con una variable, asi que `nombre` -> `name` sigue siendo valido en un fichero que ya
  // tiene la clave `name`.
  const links = new Set();
  // nombres que vienen de OTRO repo (import no relativo): su contrato es suyo, no se renombran
  const externals = new Set();
  for (const id of ids) {
    const g = id.group;
    if (g && g.kind === "{}" && clauseKeys.has(g.ini) && !clauseKeys.get(g.ini).relativo) externals.add(id.id);
  }
  for (const id of ids) {
    if (isPropertyAccess(masked, id) && !isNamespaceAccess(masked, id, namespaces)) continue;
    if (externals.has(id.id)) continue;
    const g = id.group;
    if (g && g.kind === "{}" && g.object && !id.dinamico && position(masked, id, g) === "clave") continue;
    links.add(id.id);
  }
  /** @type {Map<string, string>} */
  const local = new Map();
  /** @type {string[]} */
  const omitidos = [];
  for (const name of links) {
    const newName = mapa.get(name);
    if (!newName || newName === name) continue;
    if (RESERVED.has(newName)) continue;
    if (links.has(newName)) { omitidos.push(`${name} -> ${newName}`); continue; }
    local.set(name, newName);
  }
  // 2.cortes: cada identificador se cambia o se deja como esta
  const cortes = [];
  for (const id of ids) {
    const newName = local.get(id.id);
    if (!newName) continue;
    if (isPropertyAccess(masked, id) && !isNamespaceAccess(masked, id, namespaces)) continue;
    if (externals.has(id.id)) continue;
    const g = id.group;
    if (g && g.kind === "{}" && (clauseKeys.has(g.ini) || id.dinamico)) {
      // clausula import/export (o `await import("./local.ts")`): el nombre es el EXPORTADO
      cortes.push({ ini: id.ini, end: id.end, newName });
      continue;
    }
    if (g && g.kind === "{}" && g.object) {
      const pos = position(masked, id, g);
      if (pos === "clave") continue;
      if (pos === "abreviada" || pos === "porDefecto") {
        // abreviada o valor por defecto: la clave se conserva y el valor local se renombra
        cortes.push({ ini: id.ini, end: id.end, newName: `${id.id}: ${newName}` });
        continue;
      }
    }
    cortes.push({ ini: id.ini, end: id.end, newName });
  }
  if (!cortes.length) return { txt, cambios: 0, omitidos };
  let output = "";
  let pos = 0;
  for (const c of cortes) {
    output += txt.slice(pos, c.ini) + c.newName;
    pos = c.end;
  }
  output += txt.slice(pos);
  return { txt: output, cambios: cortes.length, omitidos };
}

/**
 * Lista los ficheros de codigo del repo (los que se barren).
 *
 * @param {string} raiz
 * @returns {string[]}
 */
export function codeFiles(raiz) {
  /** @type {string[]} */
  const out = [];
  const recorrer = (dir) => {
    let inputs = [];
    try { inputs = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of inputs) {
      if (e.name.startsWith(".") && e.name !== ".github") continue;
      const route = join(dir, e.name);
      if (e.isDirectory()) {
        if (SALTAR.has(e.name)) continue;
        recorrer(route);
        continue;
      }
      if (SALTAR.has(e.name)) continue;
      if (!CODE.has(extname(e.name))) continue;
      const rel = relative(raiz, route).split("\\").join("/");
      if (SALTAR_FICHEROS.has(rel)) continue;
      out.push(route);
    }
  };
  recorrer(raiz);
  return out;
}

/**
 * Construye el mapa GLOBAL de identificadores: cada nombre viejo tiene un solo nombre nuevo.
 *
 * El mapa sale de TODOS los identificadores del repo (no solo de las declaraciones): asi el mismo
 * nombre se renombra igual en todos los ficheros y el codigo sigue casando.
 *
 * @param {string} raiz
 * @returns {{ mapa: Map<string, string>, declarados: Map<string, string[]>, colisiones: string[] }}
 */
export function buildMap(raiz) {
  /** @type {Map<string, string>} */
  const candidatos = new Map();
  /** @type {Map<string, number>} */
  const count = new Map();
  /** @type {Map<string, string[]>} */
  const declarados = new Map();
  /** @type {string[]} */
  const colisiones = [];
  for (const f of codeFiles(raiz)) {
    const txt = readFileSync(f, "utf8");
    const { ids } = analyze(txt);
    const rel = relative(raiz, f).split("\\").join("/");
    for (const id of ids) {
      const newName = translate(id.id);
      if (newName === id.id) continue;
      if (RESERVED.has(newName)) continue;
      if (!candidatos.has(id.id)) candidatos.set(id.id, newName);
      else if (candidatos.get(id.id) !== newName) colisiones.push(`${id.id}: ${candidatos.get(id.id)} vs ${newName}`);
      count.set(id.id, (count.get(id.id) ?? 0) + 1);
      if (!declarados.has(id.id)) declarados.set(id.id, []);
      if (declarados.get(id.id).length < 12) declarados.get(id.id).push(rel);
    }
  }
  // dos nombres distintos que dan el MISMO nombre nuevo: se queda el mas usado
  /** @type {Map<string, string[]>} */
  const byNew = new Map();
  for (const [viejo, newName] of candidatos) {
    if (!byNew.has(newName)) byNew.set(newName, []);
    byNew.get(newName).push(viejo);
  }
  /** @type {Map<string, string>} */
  const mapa = new Map();
  for (const [newName, viejos] of byNew) {
    if (viejos.length === 1) {
      mapa.set(viejos[0], newName);
      continue;
    }
    const order = viejos.slice().sort((a, b) => (count.get(b) ?? 0) - (count.get(a) ?? 0));
    mapa.set(order[0], newName);
    for (const perdedor of order.slice(1)) colisiones.push(`${perdedor} -> ${newName} (choca con ${order[0]})`);
  }
  return { mapa, declarados, colisiones };
}

if (!ES_MODULO) {
  const args = process.argv.slice(2);
  const iRaiz = args.indexOf("--raiz");
  const raiz = resolve(iRaiz >= 0 ? args[iRaiz + 1] : ".");
  const { mapa, colisiones } = buildMap(raiz);
  if (args.includes("--aplicar")) {
    const excepciones = args.includes("--excepciones")
      ? JSON.parse(readFileSync(resolve(args[args.indexOf("--excepciones") + 1]), "utf8"))
      : {};
    // 1a. PASADA DE COLISIONES: si un nombre choca con otro en ALGUN fichero, no se renombra en ninguno
    // (si no, el export se renombra y el import no: el contrato se rompe).
    const chocan = new Map();
    for (const f of codeFiles(raiz)) {
      const rel = relative(raiz, f).split("\\").join("/");
      const noRenombrar = new Set(excepciones[rel] ?? []);
      const local = new Map([...mapa].filter(([k]) => !noRenombrar.has(k)));
      const r = rename(readFileSync(f, "utf8"), local);
      for (const o of r.omitidos) {
        const n = o.split(" -> ")[0];
        if (!chocan.has(n)) chocan.set(n, []);
        chocan.get(n).push(rel);
      }
    }
    for (const n of chocan.keys()) mapa.delete(n);
    console.error("COLISIONES GLOBALES (no se renombran en ningun sitio):");
    for (const [n, files] of chocan) console.error(`  ${n} (${files.length} ficheros, p.ej. ${files[0]})`);
    let tocados = 0;
    let cambios = 0;
    /** @type {string[]} */
    const omitidos = [];
    for (const f of codeFiles(raiz)) {
      const rel = relative(raiz, f).split("\\").join("/");
      const noRenombrar = new Set(excepciones[rel] ?? []);
      const local = new Map([...mapa].filter(([k]) => !noRenombrar.has(k)));
      const txt = readFileSync(f, "utf8");
      const { txt: newName, cambios: c, omitidos: omitidosFichero } = rename(txt, local);
      for (const o of omitidosFichero) omitidos.push(`${rel}: ${o}`);
      if (!c) continue;
      writeFileSync(f, newName);
      tocados++;
      cambios += c;
    }
    console.log(JSON.stringify({ ficheros: tocados, cambios, omitidos: omitidos.slice(0, 200), totalOmitidos: omitidos.length }, null, 2));
    process.exit(0);
  }
  if (args.includes("--json")) {
    console.log(JSON.stringify({ mapa: Object.fromEntries(mapa), colisiones }, null, 2));
  } else {
    console.log(`identificadores a renombrar: ${mapa.size}`);
    for (const [k, v] of mapa) console.log(`  ${k} -> ${v}`);
    if (colisiones.length) {
      console.log(`\nCOLISIONES (${colisiones.length}):`);
      for (const c of colisiones) console.log(`  ${c}`);
    }
  }
}
