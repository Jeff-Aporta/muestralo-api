/**
 * EL CAMINO RAPIDO (los atajos).
 *
 * QUE RESUELVE
 *  Las CORTESIAS y los mensajes triviales (un saludo, un "gracias", un "vale") se responden AL
 *  INSTANTE, sin llamar al modelo: milisegundos en vez de segundos. La tabla de patrones esta en
 *  un fichero de DATOS (`datos/atajos.json` en este repo), no en el codigo: se puede ampliar sin
 *  tocar el motor.
 *
 *  REGLAS DEL CAMINO RAPIDO (las usa el autor todos los dias):
 *   · el atajo solo casa con el mensaje COMPLETO: una pregunta nunca casa;
 *   · se normalizan los espacios y las mayusculas;
 *   · el texto puede llegar con delante quien escribe ("[Nombre] hola"): se quita para comparar;
 *   · `{rol}` en la respuesta se sustituye por el rol del bot (`pc` o `vps`).
 *
 * DONDE ESTA LA TABLA
 *  Se busca, en este orden: el fichero que diga la variable `TELEGRAM_ATAJOS_FICHERO`, el
 *  `atajos.json` de la carpeta que diga `TELEGRAM_ATAJOS_DIR`, el `atajos.json` de la carpeta de
 *  estado (`TELEGRAM_ESTADO_DIR`) y, por ultimo, la tabla que trae el repo (`datos/atajos.json`).
 *  No hay ninguna ruta fija en el codigo.
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { dirEstado, esObjeto } from "./threads.ts";

/** La variable de entorno con el fichero de la tabla (opcional). */
export const VAR_TABLA = "TELEGRAM_ATAJOS_FICHERO";

/** La variable de entorno con la CARPETA de la tabla (dentro esta el `atajos.json`). */
export const VAR_TABLA_DIR = "TELEGRAM_ATAJOS_DIR";

/** La variable de entorno con el rol del bot (`pc` o `vps`). */
export const VAR_ROL = "TELEGRAM_ROL";

/**
 * Un atajo: un patron (expresion regular) y la respuesta.
 * El patron tiene que casar con el mensaje COMPLETO.
 */
export type PatronAtajo = {
  id: string;
  regex: string;
  respuesta: string;
};

/** Un atajo que ha casado: cual es y que se contesta. */
export type AtajoResuelto = {
  id: string;
  respuesta: string;
};

/**
 * Un mensaje mas largo que esto NUNCA es un atajo (es una peticion, no una cortesia).
 */
export const MAX_LONGITUD = 60;

/** El texto que llega lleva delante quien escribe ("[Nombre] hola"): se quita para comparar. */
export function sinQuien(texto: string | null | undefined): string {
  return String(texto ?? "").replace(/^\s*\[[^\]]{1,80}\]\s*/, "").trim();
}

/** El texto tal como se compara: sin quien escribe, sin mayusculas y con los espacios normalizados. */
export function normaliza(texto: string | null | undefined): string {
  return sinQuien(texto).toLowerCase().replace(/\s+/g, " ").trim();
}

// ---------- la tabla ----------

type CacheTabla = { ruta: string; mtimeMs: number; patrones: PatronAtajo[] };
let cache: CacheTabla | null = null;

/** Los ficheros donde puede estar la tabla, en orden de prioridad. */
export function candidatosTabla(): string[] {
  const lista: string[] = [];
  const explicito = process.env[VAR_TABLA];
  if (typeof explicito === "string" && explicito.trim()) lista.push(path.resolve(explicito.trim()));
  const carpeta = process.env[VAR_TABLA_DIR];
  if (typeof carpeta === "string" && carpeta.trim()) lista.push(path.join(path.resolve(carpeta.trim()), "atajos.json"));
  lista.push(path.join(dirEstado(), "atajos.json"));
  lista.push(fileURLToPath(new URL("../../shortcuts.json", import.meta.url)));
  return [...new Set(lista)];
}

/** Convierte lo que hay en el fichero en una lista de atajos validos (los malos se descartan). */
export function normalizaPatrones(bruto: unknown): PatronAtajo[] {
  if (!Array.isArray(bruto)) return [];
  const salida: PatronAtajo[] = [];
  for (const patron of bruto) {
    if (!esObjeto(patron)) continue;
    const id = String(patron["id"] ?? "").trim();
    const regex = String(patron["regex"] ?? "");
    if (!id || !regex) continue;
    salida.push({ id, regex, respuesta: String(patron["respuesta"] ?? "") });
  }
  return salida;
}

/** Lee la tabla de un fichero (null si no esta o esta roto). */
function leerTabla(fichero: string): PatronAtajo[] | null {
  try {
    const info = fs.statSync(fichero);
    if (cache && cache.ruta === fichero && cache.mtimeMs === info.mtimeMs) return cache.patrones;
    const dato = JSON.parse(fs.readFileSync(fichero, "utf8")) as unknown;
    if (!esObjeto(dato) || !Array.isArray(dato["patrones"])) return null;
    const patrones = normalizaPatrones(dato["patrones"]);
    cache = { ruta: fichero, mtimeMs: info.mtimeMs, patrones };
    return patrones;
  } catch {
    return null;
  }
}

/** La tabla de atajos que se esta usando ahora. */
export function tablaAtajos(): PatronAtajo[] {
  for (const fichero of candidatosTabla()) {
    const patrones = leerTabla(fichero);
    if (patrones) return patrones;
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
    const dato = JSON.parse(fs.readFileSync(path.join(dirEstado(), "identidad.json"), "utf8")) as unknown;
    return esObjeto(dato) ? (dato as IdentidadBot) : {};
  } catch {
    return {};
  }
}

/**
 * Como se presenta este bot: NUNCA con el nombre del otro.
 * Si el rol no esta definido, no se inventa.
 */
export function nombreRol(rol: string | null | undefined = null): string {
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
export function rolPorDefecto(rol?: string | null): string | null {
  if (typeof rol === "string" && rol.trim()) return rol.trim();
  const delEntorno = process.env[VAR_ROL];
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
export function atajo(
  texto: string | null | undefined,
  { rol = null }: { rol?: string | null } = {},
): AtajoResuelto | null {
  const t = normaliza(texto);
  if (!t || t.length > MAX_LONGITUD) return null;
  for (const patron of tablaAtajos()) {
    let expresion: RegExp;
    try {
      expresion = new RegExp(patron.regex, "iu");
    } catch {
      continue; // un patron roto no tumba el bot
    }
    const casa = expresion.exec(t);
    // El atajo tiene que casar con el mensaje ENTERO: una frase con algo mas NO es una cortesia.
    if (!casa || casa.index !== 0 || casa[0].length !== t.length) continue;
    return {
      id: patron.id,
      respuesta: patron.respuesta.replaceAll("{rol}", nombreRol(rolPorDefecto(rol))),
    };
  }
  return null;
}
