// ia-gratis/mod.mjs — LENGUAJE Y VOZ GRATIS para cualquier nodo (PC, VPS o uno nuevo).
//
// QUÉ HACE
//   completarGratis(messages, opciones)  → una completación de lenguaje (Groq + OpenRouter :free)
//   transcribirGratis(bytes, opciones)   → la transcripción de un audio (Whisper de Groq)
//   rutas(opciones) / llaves(opciones)   → de dónde salen las llaves y con qué modelos se llama
//
// CÓMO SE USA EL MÓDULO (todo configurable, nada del sistema dentro)
//   - Las llaves salen del ENTORNO (GROQ_API_KEY, GROQ_API_KEY_1..N, GROQ_API_KEYS,
//     OPENROUTER_API_KEY, OPENROUTER_API_KEY_1..N) y de los FICHEROS que le pase el consumidor
//     (`archivos`, o la variable de entorno IA_GRATIS_ARCHIVOS).
//   - El estado de enfriamiento vive en memoria o en un fichero (`estado: { ruta }`).
//   - `fetch` se puede sustituir (para las pruebas) y `espera` también.
//
// REGLAS FIJAS
//   - OpenRouter: SOLO modelos `:free`. Si el id no termina en `:free`, no se llama (candado).
//   - Una llave que da 429/402/5xx entra en enfriamiento (retry-after o 20 s → 60 s → 5 min) y se salta.
//   - Nunca se escribe una llave en los logs ni en la respuesta: solo su identificador corto.
import { llaves, rutas, rutasStt, modelosDe, esGratis, entornoActual, parsearEnv } from './llaves.mjs';
import { estadoDe, estadoEnMemoria, estadoEnFichero, idLlave } from './estado.mjs';

export { llaves, rutas, rutasStt, modelosDe, esGratis, entornoActual, parsearEnv };
export { estadoDe, estadoEnMemoria, estadoEnFichero, idLlave };
export { MODELOS_GROQ_POR_DEFECTO, MODELOS_OPENROUTER_POR_DEFECTO, MODELOS_STT_POR_DEFECTO, URL_GROQ_CHAT, URL_OPENROUTER_CHAT, URL_GROQ_STT } from './llaves.mjs';

/** La espera por defecto. */
const esperaPorDefecto = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Turno de rotación (solo se usa si el estado no trae el suyo; el estado manda). */
let turno = 0;

/** Las opciones de red y de estado, con sus valores por defecto. */
function contexto(opciones = {}) {
  const estado = estadoDe(opciones.estado ?? (opciones.estadoRuta ? { ruta: opciones.estadoRuta } : {}));
  return {
    fetch: opciones.fetch ?? globalThis.fetch,
    espera: opciones.espera ?? esperaPorDefecto,
    estado: estado.siguiente ? estado : { ...estado, siguiente: () => turno++ },
    entorno: opciones.entorno ?? entornoActual(),
  };
}

/** Los mensajes a partir de un texto suelto (comodidad). */
export function comoMensajes(texto, sistema = null) {
  const m = [];
  if (sistema) m.push({ role: 'system', content: sistema });
  m.push({ role: 'user', content: String(texto ?? '') });
  return m;
}

/**
 * Una completación gratis. `json: true` exige un objeto y lo devuelve con sus campos
 * (más `_modelo` y `_llave` para saber quién respondió).
 * @param {Array<{role: string, content: string}>} messages
 * @param {object} [opciones]
 * @param {boolean} [opciones.json=true] Que la respuesta sea un objeto JSON.
 * @param {number} [opciones.maxTokens=3000]
 * @param {number} [opciones.temperatura=0.2]
 * @param {number} [opciones.intentos] Cuántos intentos como máximo (por defecto, 2 por ruta).
 * @param {object[]} [opciones.rutas] Rutas ya calculadas (para las pruebas).
 * @param {{groq?: string[], openrouter?: string[]}} [opciones.llaves] Llaves explícitas (tienen prioridad).
 * @param {string[]} [opciones.archivos] Ficheros de llaves que decide el consumidor (.env o JSON de secretos).
 * @param {string[]} [opciones.modelosGroq] Los modelos de Groq a probar.
 * @param {string[]} [opciones.modelosOpenrouter] Los modelos de OpenRouter (SOLO los `:free`).
 * @param {typeof fetch} [opciones.fetch] El fetch (para las pruebas).
 * @param {(ms: number) => Promise<void>} [opciones.espera] La espera (para las pruebas).
 * @param {object} [opciones.estado] El estado del enfriamiento ({ruta} en un fichero, o en memoria).
 * @param {number} [opciones.timeout] Milisegundos del tiempo límite de la petición.
 * @returns {Promise<object>} El objeto pedido (o `{ texto }` si `json: false`).
 */
export async function completarGratis(messages, opciones = {}) {
  const { json = true, maxTokens = 3000, temperatura = 0.2 } = opciones;
  const ctx = contexto(opciones);
  const rs = opciones.rutas ?? rutas({
    entorno: ctx.entorno,
    llaves: opciones.llaves,
    archivos: opciones.archivos,
    modelosGroq: opciones.modelosGroq,
    modelosOpenRouter: opciones.modelosOpenRouter,
  });
  if (!rs.length) throw new Error('sin llaves gratis: define GROQ_API_KEY/OPENROUTER_API_KEY o pásalas en `llaves`');
  const tope = opciones.intentos ?? rs.length * 2;
  let ultimo = '';
  for (let i = 0; i < tope; i++) {
    const libres = rs.filter((p) => ctx.estado.libre(idLlave(p)));
    if (!libres.length) {
      const min = Math.min(...rs.map((p) => ctx.estado.hasta(idLlave(p))));
      await ctx.espera(Math.max(1000, Math.min(60000, min - Date.now())));
      continue;
    }
    const p = libres[ctx.estado.siguiente() % libres.length];
    if (p.prov === 'openrouter' && !esGratis(p.modelo)) continue;   // candado: nunca se paga
    try {
      const body = { model: p.modelo, messages, temperature: temperatura, max_tokens: maxTokens };
      if (json && p.prov === 'groq') body.response_format = { type: 'json_object' };
      if (p.prov === 'groq' && /gpt-oss/.test(p.modelo)) body.reasoning_effort = 'low';
      if (p.prov === 'openrouter') body.reasoning = { effort: 'low', exclude: true };
      const r = await ctx.fetch(p.url, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + p.key, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(opciones.timeout ?? 90000),
      });
      if (r.status === 429 || r.status === 402 || r.status >= 500) {
        const ra = Number(r.headers?.get?.('retry-after'));
        ctx.estado.enfriar(idLlave(p), ra ? ra * 1000 : undefined);
        ultimo = `${idLlave(p)} ${r.status}`;
        continue;
      }
      const j = await r.json();
      if (j?.error) {
        ultimo = `${idLlave(p)} ${p.modelo}: ${j.error.message ?? j.error}`;
        if (/rate|quota|limit/i.test(ultimo)) ctx.estado.enfriar(idLlave(p));
        continue;
      }
      const texto = j?.choices?.[0]?.message?.content ?? '';
      ctx.estado.sana(idLlave(p));
      const meta = { _modelo: `${p.prov}/${p.modelo}`, _llave: '…' + String(p.key).slice(-4) };
      if (!json) return { texto, ...meta };
      const m = texto.match(/\{[\s\S]*\}/);
      if (!m) { ultimo = `${idLlave(p)} ${p.modelo}: sin JSON`; continue; }
      try { return { ...JSON.parse(m[0]), ...meta }; } catch { ultimo = `${idLlave(p)} ${p.modelo}: JSON roto`; }
    } catch (e) {
      ultimo = `${idLlave(p)}: ${e.message}`;
    }
  }
  throw new Error('ningún modelo gratis respondió: ' + ultimo);
}

/**
 * La transcripción de un audio con Whisper de Groq (rotando las llaves).
 *
 * LANZA si no puede transcribir (no hay llaves, no hay red, no hay cuota): quien llama decide.
 *
 * @param {Uint8Array|ArrayBuffer|Blob} bytes El audio.
 * @param {object} [opciones]
 * @param {string} [opciones.nombre='audio.ogg'] Nombre del fichero (Groq mira la extensión).
 * @param {string} [opciones.idioma] El idioma del audio (VACÍO = que Whisper lo detecte solo).
 * @param {string} [opciones.tipo='audio/ogg'] Tipo MIME.
 * @param {{groq?: string[], openrouter?: string[]}} [opciones.llaves] Llaves explícitas (tienen prioridad).
 * @param {string[]} [opciones.archivos] Ficheros de llaves que decide el consumidor (.env o JSON de secretos).
 * @param {object} [opciones.estado] El estado del enfriamiento ({ruta} en un fichero, o en memoria).
 * @param {typeof fetch} [opciones.fetch] El fetch (para las pruebas).
 * @param {(ms: number) => Promise<void>} [opciones.espera] La espera (para las pruebas).
 * @param {number} [opciones.intentos] Cuántos intentos como máximo.
 * @param {number} [opciones.timeout] Milisegundos del tiempo límite de la petición.
 * @param {number} [opciones.esperaMs] Qué se espera si todas las llaves están en enfriamiento.
 * @param {string[]} [opciones.modelosStt] Los modelos de STT a probar (por defecto, los de Whisper).
 * @returns {Promise<{texto: string, _modelo: string, _llave: string}>}
 */
export async function transcribirGratis(bytes, opciones = {}) {
  // El idioma es OPCIONAL: si no se dice, Whisper lo detecta solo (una nota de voz en inglés,
  // traducida como si fuera español, salía mal).
  const { nombre = 'audio.ogg', idioma = '', tipo = 'audio/ogg' } = opciones;
  const ctx = contexto(opciones);
  const rs = opciones.rutas ?? rutasStt({
    entorno: ctx.entorno,
    llaves: opciones.llaves,
    archivos: opciones.archivos,
    modelosStt: opciones.modelosStt,
  });
  if (!rs.length) throw new Error('sin llaves de Groq para STT: define GROQ_API_KEY o pásalas en `llaves`');
  let ultimo = '';
  for (let i = 0; i < (opciones.intentos ?? rs.length * 2); i++) {
    const libres = rs.filter((p) => ctx.estado.libre(idLlave(p)));
    if (!libres.length) { await ctx.espera(opciones.esperaMs ?? 5000); continue; }
    const p = libres[ctx.estado.siguiente() % libres.length];
    const fd = new FormData();
    fd.append('file', new Blob([bytes], { type: tipo }), nombre);
    fd.append('model', p.modelo);
    if (idioma) fd.append('language', idioma);
    fd.append('response_format', 'json');
    try {
      const r = await ctx.fetch(p.url, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + p.key },
        body: fd,
        signal: AbortSignal.timeout(opciones.timeout ?? 120000),
      });
      if (r.status === 429 || r.status === 402 || r.status >= 500) {
        const ra = Number(r.headers?.get?.('retry-after'));
        ctx.estado.enfriar(idLlave(p), ra ? ra * 1000 : undefined);
        ultimo = `${idLlave(p)} ${r.status}`;
        continue;
      }
      const j = await r.json();
      if (j?.error) { ultimo = `${idLlave(p)}: ${j.error.message ?? j.error}`; continue; }
      ctx.estado.sana(idLlave(p));
      return { texto: String(j?.text ?? '').trim(), _modelo: `groq/${p.modelo}`, _llave: '…' + String(p.key).slice(-4) };
    } catch (e) {
      ultimo = `${idLlave(p)}: ${e.message}`;
    }
  }
  throw new Error('STT gratis falló: ' + ultimo);
}
