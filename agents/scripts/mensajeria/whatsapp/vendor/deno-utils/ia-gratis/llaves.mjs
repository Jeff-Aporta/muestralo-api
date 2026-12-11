// ia-gratis/llaves.mjs — de dónde salen las llaves y qué rutas (proveedor + modelo) se pueden usar.
//
// REGLA DE ESTE REPO (es PÚBLICO): aquí no hay secretos, ni rutas del sistema, ni nombres de llaves.
// El CONSUMIDOR decide: le pasa las llaves, o le dice qué ficheros leer. El módulo solo lee lo que le dan.
//
// Contrato de entorno (nombres estándar del proveedor, no secretos):
//   GROQ_API_KEY, GROQ_API_KEY_1..N, GROQ_API_KEYS (lista separada por comas)
//   OPENROUTER_API_KEY, OPENROUTER_API_KEY_1..N, OPENROUTER_API_KEYS
//
// Ficheros (rutas que decide el consumidor, nunca fijas aquí):
//   archivos → ficheros .env (KEY=VALUE) o JSON de secretos; se detectan solos.
//   En un JSON de secretos, una propiedad cuyo CAMINO contenga «groq» aporta llaves de Groq
//   y una cuyo camino contenga «openrouter» aporta llaves de OpenRouter, PERO solo si el valor
//   parece de verdad una credencial: la hoja se llama como una llave (apiKey, key, token…) o el
//   valor tiene forma de token. Así no se cuelan la URL base, los ids de modelo ni las notas.
import { readFileSync } from 'node:fs';

/** Endpoint de chat completions de Groq (OpenAI-compatible). */
export const URL_GROQ_CHAT = 'https://api.groq.com/openai/v1/chat/completions';
/** Endpoint de chat completions de OpenRouter (OpenAI-compatible). */
export const URL_OPENROUTER_CHAT = 'https://openrouter.ai/api/v1/chat/completions';
/** Endpoint de transcripción de Groq (Whisper). */
export const URL_GROQ_STT = 'https://api.groq.com/openai/v1/audio/transcriptions';

/** Modelos de Groq por defecto (se pueden cambiar con `GRATIS_MODELOS_GROQ`). */
export const MODELOS_GROQ_POR_DEFECTO = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];
/** Modelos de OpenRouter por defecto: SOLO los que terminan en `:free` (nunca se gasta saldo). */
export const MODELOS_OPENROUTER_POR_DEFECTO = [
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'nvidia/nemotron-3.5-lightning:free',
  'particle-ai/particle-1:free',
];
/** Modelos de STT por defecto (Whisper de Groq). */
export const MODELOS_STT_POR_DEFECTO = ['whisper-large-v3-turbo', 'whisper-large-v3'];

/** El candado: un modelo de OpenRouter solo es válido si su id termina en `:free`. */
export const esGratis = (modelo) => typeof modelo === 'string' && modelo.trim().endsWith(':free');

/** El entorno del proceso (Node y Deno), tolerante a que falten permisos. */
export function entornoActual() {
  try {
    if (typeof process !== 'undefined' && process && process.env) return process.env;
  } catch { /* sin permiso de entorno */ }
  try {
    if (typeof Deno !== 'undefined' && Deno?.env?.toObject) return Deno.env.toObject();
  } catch { /* sin permiso de entorno */ }
  return {};
}

/** Una lista de valores separada por comas (limpia, sin vacíos). */
function desdeLista(bruto) {
  return String(bruto ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
}

/** Los nombres de variable que aportan llaves de un proveedor (patrón común del proveedor). */
const RE_VAR = (prefijo) => new RegExp(`^${prefijo}_API_KEY(_\\d+)?$`);
const RE_VAR_LISTA = (prefijo) => new RegExp(`^${prefijo}_API_KEYS$`);

/** Una hoja cuyo nombre habla de una credencial (apiKey, key, token, clave…). */
const RE_NOMBRE_CLAVE = /key|clave|llave|token/i;
/** Cómo empieza una llave de cada proveedor (lo público de cada API). */
const PREFIJOS_LLAVE = { groq: /^gsk_/i, openrouter: /^sk-or-/i };

/**
 * ¿Este valor de un JSON de secretos es una llave de verdad?
 * Un JSON de secretos mezcla llaves con URLs, ids de modelo, notas y usuarios: si se cogía todo
 * lo que estaba bajo «openrouter», salían 17 «llaves» que no eran llaves (401 y cabeceras rotas).
 * Solo pasa si la hoja se llama como una credencial o si el valor tiene el prefijo del proveedor.
 * El valor tiene que ser ASCII imprimible (una llave va en una cabecera: sin espacios ni acentos).
 */
export function pareceCredencial(nombreHoja, valor, prov) {
  const v = String(valor ?? '').trim();
  if (!v || !/^[\x21-\x7E]+$/.test(v)) return false;
  if (v.includes('://')) return false;                       // una URL no es una llave
  if (RE_NOMBRE_CLAVE.test(String(nombreHoja ?? ''))) return true;
  return PREFIJOS_LLAVE[prov]?.test(v) ?? false;
}

/** Recorre un JSON y separa las cadenas que hay en caminos con «groq» / «openrouter». */
function recolectarDeJson(nodo, camino, acc) {
  if (Array.isArray(nodo)) {
    for (const v of nodo) recolectarDeJson(v, camino, acc);
    return;
  }
  if (nodo && typeof nodo === 'object') {
    for (const [k, v] of Object.entries(nodo)) recolectarDeJson(v, camino ? `${camino}.${k}` : k, acc);
    return;
  }
  if (typeof nodo !== 'string' || !nodo.trim()) return;
  const c = camino.toLowerCase();
  const prov = c.includes('groq') ? 'groq' : c.includes('openrouter') ? 'openrouter' : '';
  if (!prov) return;
  const hoja = camino.split('.').pop() ?? '';
  if (pareceCredencial(hoja, nodo, prov)) acc[prov].add(nodo.trim());
}

/** Parsea un fichero .env (KEY=VALUE, admite comillas y comentarios). */
export function parsearEnv(texto) {
  const salida = {};
  for (const linea of String(texto ?? '').split(/\r?\n/)) {
    const m = linea.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let valor = m[2].trim();
    if ((valor.startsWith('"') && valor.endsWith('"') && valor.length > 1) || (valor.startsWith("'") && valor.endsWith("'") && valor.length > 1)) {
      valor = valor.slice(1, -1);
    } else {
      valor = valor.replace(/\s+#.*$/, '').trim();
    }
    salida[m[1]] = valor;
  }
  return salida;
}

/** Lectura de texto best-effort (Node y Deno: ambos aceptan `node:fs`). */
function readText(ruta) {
  return readFileSync(ruta, 'utf8');
}

/** Los ficheros que el consumidor pasa: se detectan solos (.env o JSON de secretos). */
export function archivosDe(opciones = {}, entorno = entornoActual()) {
  const desdeVariable = String(entorno.IA_GRATIS_ARCHIVOS ?? '')
    .split(/[;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
  return [...new Set([...(opciones.archivos ?? []), ...desdeVariable])];
}

/**
 * Las llaves disponibles, sin duplicados.
 * @param {object} [opciones]
 * @param {object} [opciones.entorno]    Variables de entorno (por defecto, las del proceso).
 * @param {string[]} [opciones.archivos] Ficheros a leer (.env o JSON de secretos; se detectan solos).
 * @param {{groq?: string[], openrouter?: string[]}} [opciones.llaves] Llaves explícitas (tienen prioridad).
 * @returns {{groq: string[], openrouter: string[]}}
 */
export function llaves(opciones = {}) {
  const acc = { groq: new Set(), openrouter: new Set() };
  for (const x of opciones.llaves?.groq ?? []) acc.groq.add(x);
  for (const x of opciones.llaves?.openrouter ?? []) acc.openrouter.add(x);

  const entorno = { ...(opciones.entorno ?? entornoActual()) };
  for (const archivo of archivosDe(opciones, entorno)) {
    let texto = '';
    try { texto = readText(archivo); } catch { continue; }
    // Un JSON de secretos se reconoce por empezar por «{»: se recorre buscando groq/openrouter.
    if (texto.trim().startsWith('{')) {
      try { recolectarDeJson(JSON.parse(texto), '', acc); } catch { /* no es JSON válido */ }
      continue;
    }
    Object.assign(entorno, parsearEnv(texto));
  }
  for (const [k, v] of Object.entries(entorno)) {
    if (!v) continue;
    if (RE_VAR('GROQ').test(k)) acc.groq.add(String(v).trim());
    else if (RE_VAR_LISTA('GROQ').test(k)) for (const x of desdeLista(v)) acc.groq.add(x);
    else if (RE_VAR('OPENROUTER').test(k)) acc.openrouter.add(String(v).trim());
    else if (RE_VAR_LISTA('OPENROUTER').test(k)) for (const x of desdeLista(v)) acc.openrouter.add(x);
  }
  return { groq: [...acc.groq].filter(Boolean), openrouter: [...acc.openrouter].filter(Boolean) };
}

/**
 * Los modelos a usar, según el entorno y el candado `:free` de OpenRouter.
 * @param {object} [entorno] Variables de entorno.
 * @param {object} [opciones] `{ modelosGroq, modelosOpenRouter, modelosStt }` para fijarlos.
 */
export function modelosDe(entorno = entornoActual(), opciones = {}) {
  const lista = (bruto) => String(bruto ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const groq = opciones.modelosGroq ?? lista(entorno.GRATIS_MODELOS_GROQ);
  const or = opciones.modelosOpenRouter ?? lista(entorno.GRATIS_MODELOS_OR);
  const stt = opciones.modelosStt ?? lista(entorno.GRATIS_MODELOS_STT);
  return {
    groq: groq.length ? groq : [...MODELOS_GROQ_POR_DEFECTO],
    openrouter: (or.length ? or : [...MODELOS_OPENROUTER_POR_DEFECTO]).filter(esGratis),
    stt: stt.length ? stt : [...MODELOS_STT_POR_DEFECTO],
  };
}

/**
 * Todas las combinaciones (llave, modelo) disponibles, intercaladas por llave para repartir la carga.
 * OpenRouter solo entra con modelos `:free` (candado, también comprobado en la llamada).
 * @param {object} [opciones] las mismas de `llaves()`.
 */
export function rutas(opciones = {}) {
  const { groq, openrouter } = llaves(opciones);
  const m = modelosDe(opciones.entorno ?? entornoActual(), opciones);
  const salida = [];
  const maxM = Math.max(m.groq.length, m.openrouter.length);
  for (let i = 0; i < maxM; i++) {
    for (const k of groq) if (m.groq[i]) salida.push({ prov: 'groq', url: URL_GROQ_CHAT, key: k, modelo: m.groq[i] });
    for (const k of openrouter) if (m.openrouter[i]) salida.push({ prov: 'openrouter', url: URL_OPENROUTER_CHAT, key: k, modelo: m.openrouter[i] });
  }
  return salida;
}

/** Las rutas de STT (Groq Whisper): cada modelo con cada llave de Groq. */
export function rutasStt(opciones = {}) {
  const { groq } = llaves(opciones);
  const m = modelosDe(opciones.entorno ?? entornoActual(), opciones);
  return m.stt.flatMap((modelo) => groq.map((key) => ({ prov: 'groq', key, modelo, url: URL_GROQ_STT })));
}
