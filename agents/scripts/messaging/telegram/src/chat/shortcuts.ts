/**
 * EL CAMINO RAPIDO (los atajos).
 *
 * QUE RESUELVE
 *  Las CORTESIAS y los mensajes triviales (un saludo, un "gracias", un "vale") se responden AL
 *  INSTANTE, sin llamar al modelo: milisegundos en vez de segundos. La tabla de patrones esta en
 *  un fichero de DATOS (`datos/shortcuts.json` en este repo), no en el codigo: se puede ampliar sin
 *  tocar el motor.
 *
 *  REGLAS DEL CAMINO RAPIDO (las usa el autor todos los dias):
 *   · el atajo solo casa con el mensaje COMPLETO: una pregunta nunca casa;
 *   · se normalizan los espacios y las mayusculas;
 *   · el texto puede llegar con delante quien escribe ("[Nombre] hola"): se quita para comparar;
 *   · `{role}` en la respuesta se sustituye por el rol del bot (`pc` o `vps`).
 *
 * DONDE ESTA LA TABLA
 *  Se busca, en este orden: el fichero que diga la variable `TELEGRAM_ATAJOS_FICHERO`, el
 *  `shortcuts.json` de la carpeta que diga `TELEGRAM_ATAJOS_DIR`, el `shortcuts.json` de la carpeta de
 *  estado (`TELEGRAM_ESTADO_DIR`) y, por ultimo, la tabla que trae el repo (`datos/shortcuts.json`).
 *  No hay ninguna ruta fija en el codigo.
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { dirState, esObject } from "./threads.ts";

/** La variable de entorno con el fichero de la tabla (opcional). */
export const VAR_TABLE = "TELEGRAM_ATAJOS_FICHERO";

/** La variable de entorno con la CARPETA de la tabla (dentro esta el `shortcuts.json`). */
export const VAR_TABLE_DIR = "TELEGRAM_ATAJOS_DIR";

/** La variable de entorno con el rol del bot (`pc` o `vps`). */
export const VAR_ROLE = "TELEGRAM_ROL";

/**
 * Un atajo: un patron (expresion regular) y la respuesta.
 * El patron tiene que casar con el mensaje COMPLETO.
 */
export type PatronShortcut = {
  id: string;
  regex: string;
  response: string;
};

/** Un atajo que ha casado: cual es y que se contesta. */
export type ShortcutResolved = {
  id: string;
  response: string;
};

/**
 * Un mensaje mas largo que esto NUNCA es un atajo (es una peticion, no una cortesia).
 */
export const MAX_LONGITUD = 60;

/** El texto que llega lleva delante quien escribe ("[Nombre] hola"): se quita para comparar. */
export function sinQuien(text: string | null | undefined): string {
  return String(text ?? "").replace(/^\s*\[[^\]]{1,80}\]\s*/, "").trim();
}

/** El texto tal como se compara: sin quien escribe, sin mayusculas y con los espacios normalizados. */
export function normaliza(text: string | null | undefined): string {
  return sinQuien(text).toLowerCase().replace(/\s+/g, " ").trim();
}

// ---------- la tabla ----------

type CacheTable = { ruta: string; mtimeMs: number; patterns: PatronShortcut[] };
let cache: CacheTable | null = null;

/** Los ficheros donde puede estar la tabla, en orden de prioridad. */
export function candidatosTable(): string[] {
  const list: string[] = [];
  const explicito = process.env[VAR_TABLE];
  if (typeof explicito === "string" && explicito.trim()) list.push(path.resolve(explicito.trim()));
  const carpeta = process.env[VAR_TABLE_DIR];
  if (typeof carpeta === "string" && carpeta.trim()) list.push(path.join(path.resolve(carpeta.trim()), "shortcuts.json"));
  list.push(path.join(dirState(), "shortcuts.json"));
  list.push(fileURLToPath(new URL("../../shortcuts.json", import.meta.url)));
  return [...new Set(list)];
}

/** Convierte lo que hay en el fichero en una lista de atajos validos (los malos se descartan). */
export function normalizaPatrones(bruto: unknown): PatronShortcut[] {
  if (!Array.isArray(bruto)) return [];
  const output: PatronShortcut[] = [];
  for (const patron of bruto) {
    if (!esObject(patron)) continue;
    const id = String(patron["id"] ?? "").trim();
    const regex = String(patron["regex"] ?? "");
    if (!id || !regex) continue;
    output.push({ id, regex, response: String(patron["response"] ?? "") });
  }
  return output;
}

/** Lee la tabla de un fichero (null si no esta o esta roto). */
function readTable(fichero: string): PatronShortcut[] | null {
  try {
    const info = fs.statSync(fichero);
    if (cache && cache.ruta === fichero && cache.mtimeMs === info.mtimeMs) return cache.patterns;
    const dato = JSON.parse(fs.readFileSync(fichero, "utf8")) as unknown;
    if (!esObject(dato) || !Array.isArray(dato["patterns"])) return null;
    const patterns = normalizaPatrones(dato["patterns"]);
    cache = { ruta: fichero, mtimeMs: info.mtimeMs, patterns };
    return patterns;
  } catch {
    return null;
  }
}

/** La tabla de atajos que se esta usando ahora. */
export function tableShortcuts(): PatronShortcut[] {
  for (const fichero of candidatosTable()) {
    const patterns = readTable(fichero);
    if (patterns) return patterns;
  }
  return [];
}

// ---------- quien es este bot ----------

/** La identidad del bot en Telegram (la escribe getMe al arrancar). */
export type IdentidadBot = {
  first_name?: string;
  nombre?: string;
  username?: string;
  bot_id?: number | string;
};

/** La identidad guardada en la carpeta de estado (`identidad.json`), o {} si no hay. */
export function identidad(): IdentidadBot {
  try {
    const dato = JSON.parse(fs.readFileSync(path.join(dirState(), "identidad.json"), "utf8")) as unknown;
    return esObject(dato) ? (dato as IdentidadBot) : {};
  } catch {
    return {};
  }
}

/**
 * Como se presenta este bot: NUNCA con el nombre del otro.
 * Si el rol no esta definido, no se inventa.
 */
export function roleName(rol: string | null | undefined = null): string {
  const id = identidad();
  const quien = id.first_name || id.nombre ||
    (id.username ? `@${id.username}` : rol === "pc" ? "Bot local" : rol === "vps" ? "Bot del VPS" : "este bot");
  if (rol === "pc") return `${quien}, el bot local de tu PC`;
  if (rol === "vps") return `${quien}, el bot del VPS`;
  return `${quien} (rol por definir)`;
}

/**
 * El rol del bot: el que se pase, o el de la variable de entorno.
 *
 * Si no hay ninguno, se usa el NODO (`TELEGRAM_NODO`): el rol del bot y el nodo son lo mismo
 * (el bot del PC, el bot del VPS). Antes de esto, un bot sin `TELEGRAM_ROL` se presentó como
 * "este bot (rol por definir)".
 */
export function defaultRole(rol?: string | null): string | null {
  if (typeof rol === "string" && rol.trim()) return rol.trim();
  const delEntorno = process.env[VAR_ROLE];
  if (typeof delEntorno === "string" && delEntorno.trim()) return delEntorno.trim();
  const nodo = process.env["TELEGRAM_NODO"] ?? process.env["TELEGRAM_MAQUINA"] ?? "";
  const nodoNormalizado = String(nodo).trim().toLowerCase();
  return nodoNormalizado === "pc" || nodoNormalizado === "vps" ? nodoNormalizado : null;
}

// ---------- el atajo ----------

/**
 * Devuelve `{ id, respuesta }` si el texto es una cortesia conocida, o null.
 * Solo casa con el mensaje COMPLETO (saludos, agradecimientos, etc.): una pregunta nunca casa.
 */
export function shortcut(
  text: string | null | undefined,
  { rol = null }: { rol?: string | null } = {},
): ShortcutResolved | null {
  const t = normaliza(text);
  if (!t || t.length > MAX_LONGITUD) return null;
  for (const patron of tableShortcuts()) {
    let expression: RegExp;
    try {
      expression = new RegExp(patron.regex, "iu");
    } catch {
      continue; // un patron roto no tumba el bot
    }
    const casa = expression.exec(t);
    // El atajo tiene que casar con el mensaje ENTERO: una frase con algo mas NO es una cortesia.
    if (!casa || casa.index !== 0 || casa[0].length !== t.length) continue;
    return {
      id: patron.id,
      response: patron.response.replaceAll("{role}", roleName(defaultRole(rol))),
    };
  }
  return null;
}
