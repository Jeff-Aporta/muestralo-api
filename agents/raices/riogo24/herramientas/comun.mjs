// comun.mjs — lo que comparten buscar y cotizar: abrir el catálogo y casar un texto del cliente con un producto.
//
// EL CATÁLOGO SE ABRE CON UN CONTROLADOR DER DE SOLO LECTURA (herramientas/catalogo.mjs): las entidades se declaran
// allí y las filas salen como POJOs. Antes se leía con `node:sqlite` y SQL crudo; ahora es DER.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { abrir, productosActivos } from './catalogo.mjs';

export const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
export { abrir };

/** Texto plano: minúsculas, sin tildes ni signos, espacios simples. */
export const plano = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim();

// Palabras que no ayudan a distinguir un producto.
const VACIAS = new Set(['de', 'la', 'el', 'los', 'las', 'un', 'una', 'unos', 'unas', 'con', 'y', 'para', 'por', 'del', 'al', 'en', 'x']);
// Las palabras del texto. Se quedan las de más de una letra Y las que llevan números dentro («Manzana 3 L»,
// «Coca Cola 2.5l»): si los números no se vieran, «Manzana 3 L» y «Manzana 1.5» serían el mismo producto y el
// cliente pagaría el precio equivocado.
const palabras = (s) => plano(s).split(' ').filter((w) => (w.length > 1 || /\d/.test(w)) && !VACIAS.has(w));
// Singular sencillo (hamburguesas -> hamburguesa, limonadas -> limonada).
// Sinónimos de cómo habla el cliente → cómo se llama en el menú (se amplía en SINONIMOS.md).
const SINONIMOS = { hamburguesa: 'burger', hamburguesas: 'burger', burguer: 'burger', perro: 'hot', perros: 'hot', hotdog: 'hot', perrito: 'hot',
  gaseosa: 'gaseosa', coca: 'coca', papas: 'papa', papitas: 'papa', francesa: 'francesa', queso: 'chees', cheese: 'chees', hawaiana: 'hawaii' };
const sin = (w) => SINONIMOS[w] ?? w;
const raiz = (w) => (w.length > 4 && w.endsWith('es') ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);

/**
 * ¿Una palabra es el principio de la otra, cuando lo que sobra son letras? («5» ~ «5l», «3» ~ «3l»,
 * «2» ~ «2unid»). Solo para palabras con números: «1» NO es «100».
 */
const prefijo = (a, b) => a.startsWith(b) && !/\d/.test(a.slice(b.length));

/** Puntaje de parecido entre lo que dijo el cliente y un nombre del catálogo (0 = nada). */
export function puntaje(pedido, nombre) {
  const p = palabras(pedido).map(sin).map(raiz);
  const n = palabras(nombre).map(sin).map(raiz);
  if (!p.length || !n.length) return 0;
  if (plano(pedido) === plano(nombre)) return 100;
  const casan = p.filter((w) => n.some((m) => m === w || (w.length > 3 && (m.startsWith(w) || w.startsWith(m))) ||
    (/\d/.test(w) && (prefijo(m, w) || prefijo(w, m)))));
  if (!casan.length) return 0;
  // Todas las palabras del cliente tienen que estar; se premia que el nombre no tenga muchas palabras de más.
  if (casan.length < p.length) return 0;
  return Math.round(60 + 40 * (casan.length / n.length));
}

/** Los productos activos que casan con un texto, del más parecido al menos. */
export async function candidatos(cat, texto, max = 5) {
  const filas = await productosActivos(cat);
  // El nombre manda; la categoría ayuda ("hamburguesa doble" → categoría HAMBURGUESAS + "doble" en el nombre).
  // La fila sale con las MISMAS columnas de siempre (la categoría solo ayuda a puntuar, no se devuelve).
  return filas.map((f) => ({
    codigo: f.codigo,
    nombre: f.nombre,
    descripcion: f.descripcion,
    categoria: f.categoria,
    precio: f.precio,
    puntaje: Math.max(puntaje(texto, f.nombre), puntaje(texto, f.nombre + ' ' + (f.cat?.nombre ?? '')) - 5),
  }))
    .filter((f) => f.puntaje > 0)
    .sort((a, b) => b.puntaje - a.puntaje || a.precio - b.precio)
    .slice(0, max);
}

export const pesos = (n) => '$' + Math.round(n).toLocaleString('es-CO');

/**
 * Las palabras del texto CON los números dentro («3 l manzana» → manzana, 3). Sirve para comparar lo que dijo el
 * cliente con el NOMBRE del catálogo y saber si un número era parte del nombre y no una cantidad.
 */
export const palabrasConNumero = (s) => plano(s).split(' ').filter((w) => /\d/.test(w) || w.length > 1).map(sin).map(raiz);

/** Las palabras de número del idioma de la app: lo que el cliente escribe para decir cuántas unidades quiere. */
export const NUMEROS = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 };

/**
 * El siguiente token de CANTIDAD al principio del texto y lo que queda detrás. Solo puede ser un número escrito
 * (dígitos) o una palabra de número del idioma de la app: una palabra del NOMBRE de un producto («doble»,
 * «triple») nunca es una cantidad.
 */
export function siguienteCantidad(texto) {
  const d = texto.match(/^(\d+)\s*(?:[x×]\s+)?/);
  if (d) return { token: d[1], n: Math.max(1, Number(d[1])), resto: texto.slice(d[0].length).trim() };
  const p = texto.match(/^(un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\b/);
  if (p) return { token: p[1], n: NUMEROS[p[1]], resto: texto.slice(p[0].length).trim() };
  return null;
}

/** El texto sin su cantidad inicial («2 burgers» → «burgers»). */
export const sinCantidad = (texto) => siguienteCantidad(texto)?.resto ?? String(texto ?? '').trim();

/**
 * ¿Ese número es parte del NOMBRE del producto y no una cantidad?
 *
 * - «3 l manzana»: el producto del menú es «Manzana 3 L» → el 3 va con el nombre y NO cuenta unidades.
 * - «3 manzana 3 l»: el resto del texto es el nombre COMPLETO → sí son 3 unidades.
 * - «2 coca cola»: el nombre («Coca Cola 400») no tiene ese número → es una cantidad.
 */
export function numeroEnElNombre(nombre, numero, resto) {
  const n = new Set(palabrasConNumero(nombre));
  if (!n.has(numero)) return false;                     // el número no está en el nombre: es cantidad
  const r = new Set(palabrasConNumero(resto));
  const mismo = (a, b) => a.size === b.size && [...a].every((w) => b.has(w));
  if (mismo(r, n)) return false;                       // el resto es el nombre entero: el número es cantidad
  const sinNumero = new Set([...n].filter((w) => w !== numero));
  return mismo(r, sinNumero);                          // el resto es el nombre SIN ese número: es parte del nombre
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// EL CASE POR SIGNIFICADO (en cualquier idioma): cuando el texto no casa por palabras con ningún producto («add one more
// double burger», «ohne Pommes»), se compara su embedding multilingüe (bge-m3, el embebedor local del clasificador:
// 127.0.0.1:8087/embeber) con el de cada producto del catálogo. Los vectores del catálogo se guardan en
// datos/catalogo-vectores.json (se rehacen solos si cambia el catálogo). Sin embebedor, no se inventa nada.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
import { readFileSync, writeFileSync } from 'node:fs';

/** A partir de este parecido, el producto es el que el cliente nombró. */
export const UMBRAL_SEMANTICO = 0.55;
const URL_EMB = () => (process.env.EMBEBER_URL || 'http://127.0.0.1:8087/embeber');

async function embeber(textos) {
  try {
    const r = await fetch(URL_EMB(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ inputs: textos }), signal: AbortSignal.timeout(60000) });
    const v = await r.json();
    return Array.isArray(v) && v.length === textos.length ? v : null;
  } catch {
    return null;
  }
}

let cacheCatalogo = null;
let sinEmbebedor = false; // si falló una vez en este proceso, no se reintenta en cada texto
/** Los vectores del catálogo (del archivo si sigue vigente; si no, se calculan y se intenta guardarlos). */
async function vectoresCatalogo(cat) {
  if (cacheCatalogo) return cacheCatalogo;
  if (sinEmbebedor) return null;
  const filas = (await productosActivos(cat)).slice().sort((a, b) => String(a.codigo).localeCompare(String(b.codigo)));
  const firma = filas.map((f) => `${f.codigo}:${f.nombre}`).join('|');
  const ruta = join(RAIZ, 'datos', 'catalogo-vectores.json');
  try {
    const guardado = JSON.parse(readFileSync(ruta, 'utf8'));
    if (guardado.firma === firma) return (cacheCatalogo = guardado.items);
  } catch { /* no hay o está viejo */ }
  const items = [];
  for (let i = 0; i < filas.length; i += 16) {
    const lote = filas.slice(i, i + 16);
    const v = await embeber(lote.map((f) => [f.nombre, f.descripcion, f.cat?.nombre ?? ''].filter(Boolean).join(' · ')));
    if (!v) { sinEmbebedor = true; return null; }
    lote.forEach((f, k) => items.push({ codigo: f.codigo, nombre: f.nombre, v: v[k] }));
  }
  try { writeFileSync(ruta, JSON.stringify({ firma, items })); } catch { /* raíz de solo lectura: queda en memoria */ }
  return (cacheCatalogo = items);
}

/**
 * El producto que nombra un texto, POR SIGNIFICADO (null si nada se parece lo bastante o no hay embebedor).
 * `entre`: si se da, solo se busca entre esos códigos (p. ej. lo que ya está en la cuenta, para QUITAR).
 */
export async function productoPorSignificado(cat, texto, entre = null) {
  const catalogo = await vectoresCatalogo(cat);
  if (!catalogo) return null;
  const [v] = (await embeber([texto])) ?? [];
  if (!v) return null;
  let mejor = null;
  for (const it of catalogo) {
    if (entre && !entre.has(it.codigo)) continue;
    const p = it.v.reduce((s, x, i) => s + x * v[i], 0);
    if (!mejor || p > mejor.p) mejor = { ...it, p };
  }
  return mejor && mejor.p >= UMBRAL_SEMANTICO ? { codigo: mejor.codigo, nombre: mejor.nombre, parecido: Number(mejor.p.toFixed(3)) } : null;
}
