// reintentos/reintentar.mjs — reintentar una operación que puede fallar y volver a funcionar.
//
// QUÉ GARANTIZA
//   - Espera creciente entre intentos (con un poco de azar para que varios clientes no
//     machaquen el mismo servicio a la vez).
//   - Si la respuesta trae `Retry-After`, ese tiempo es el que manda.
//   - El último error se propaga: si todos los intentos fallan, se lanza el último.
//
// QUÉ NO HACE
//   - No decide QUÉ se reintenta (eso es regla de cada producto) ni guarda estado entre llamadas.

/** La espera por defecto. */
const esperaPorDefecto = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** El `Retry-After` de una respuesta (segundos o fecha HTTP), en milisegundos. */
export function retryAfterMs(respuesta) {
  const bruto = respuesta?.headers?.get?.('retry-after');
  if (!bruto) return null;
  const segundos = Number(bruto);
  if (Number.isFinite(segundos)) return Math.max(0, segundos * 1000);
  const fecha = Date.parse(bruto);
  if (Number.isFinite(fecha)) return Math.max(0, fecha - Date.now());
  return null;
}

/**
 * Ejecuta `accion` hasta que funcione o se acaben los intentos.
 * @param {Function} accion  Qué hacer en cada intento (puede ser async).
 * @param {object} [opciones]
 * @param {number} [opciones.intentos=3] Cuántos intentos en total.
 * @param {number} [opciones.esperaInicial=500] Espera antes del segundo intento (ms).
 * @param {number} [opciones.factor=2] Cuánto crece la espera cada vez.
 * @param {number} [opciones.esperaMaxima=30000] Tope de la espera (ms).
 * @param {number} [opciones.azar=0.2] Fracción de la espera que se aleja al azar (0 = sin azar).
 * @param {boolean} [opciones.respetarRetryAfter=true] Si la respuesta trae Retry-After, ese manda.
 * @param {Function} [opciones.espera] La espera (para las pruebas).
 * @param {Function} [opciones.onError] Aviso por intento fallido (intento, error).
 * @returns {Promise<*>} Lo que devuelva `accion`.
 */
export async function reintentar(accion, opciones = {}) {
  const {
    intentos = 3, esperaInicial = 500, factor = 2, esperaMaxima = 30000,
    azar = 0.2, respetarRetryAfter = true, espera = esperaPorDefecto,
    onError = null,
  } = opciones;
  let ultimoError = null;
  for (let i = 0; i < Math.max(1, intentos); i++) {
    try {
      return await accion(i);
    } catch (e) {
      ultimoError = e;
      if (onError) { try { onError(i, e); } catch { /* el aviso no rompe el reintento */ } }
      if (i >= Math.max(1, intentos) - 1) break;
      let ms = Math.min(esperaMaxima, esperaInicial * factor ** i);
      if (azar > 0) ms = Math.round(ms * (1 + (Math.random() * 2 - 1) * azar));
      if (respetarRetryAfter) {
        const ra = retryAfterMs(e?.respuesta ?? e?.response ?? null);
        if (ra !== null) ms = Math.min(esperaMaxima, ra);
      }
      await espera(Math.max(0, ms));
    }
  }
  throw ultimoError;
}

/**
 * Espera a que `condicion()` sea cierta (la condición puede ser async). Espera corta entre rondas.
 * @param {Function} condicion  Qué se comprueba en cada ronda.
 * @param {object} [opciones]
 * @param {number} [opciones.intentos=30] Cuántas rondas.
 * @param {number} [opciones.espera=1000] Espera entre rondas (ms).
 * @param {Function} [opciones.esperaFn] La espera (para las pruebas).
 * @returns {Promise<*>} Lo que devuelva la condición.
 */
export async function esperarHasta(condicion, opciones = {}) {
  const { intentos = 30, espera: ms = 1000, esperaFn = esperaPorDefecto } = opciones;
  for (let i = 0; i < Math.max(1, intentos); i++) {
    const r = await condicion(i);
    if (r) return r;
    await esperaFn(ms);
  }
  return null;
}
