// ia-gratis/cli.mjs — el CLI del módulo (Node y Deno).
//   node ia-gratis/cli.mjs probar                 → una llamada mínima por cada (llave, proveedor)
//   node ia-gratis/cli.mjs transcribir <archivo> [--idioma es]
// Las llaves salen del entorno y de los ficheros que declare el consumidor (IA_GRATIS_ARCHIVOS).
import { readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { llaves, rutas, rutasStt } from './llaves.mjs';
import { completarGratis, transcribirGratis } from './mod.mjs';

/** El tipo MIME según la extensión del audio (Groq mira el nombre, no solo el mime). */
export const TIPOS_AUDIO = {
  ogg: 'audio/ogg', oga: 'audio/ogg', mp3: 'audio/mpeg', wav: 'audio/wav',
  m4a: 'audio/mp4', mp4: 'audio/mp4', webm: 'audio/webm', aac: 'audio/aac', flac: 'audio/flac',
};

/** Una llamada mínima por cada llave (para ver qué llave responde y cuál está caída). */
export async function probar(opciones = {}) {
  const { groq, openrouter } = llaves(opciones);
  console.log(`llaves: groq ${groq.length} · openrouter ${openrouter.length}`);
  const vistas = new Set();
  for (const p of rutas(opciones)) {
    if (vistas.has(p.key)) continue;
    vistas.add(p.key);
    const t = Date.now();
    try {
      const r = await fetch(p.url, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + p.key, 'content-type': 'application/json' },
        body: JSON.stringify({ model: p.modelo, messages: [{ role: 'user', content: 'Responde solo {"ok":true}' }], max_tokens: 400 }),
        signal: AbortSignal.timeout(60000),
      });
      const j = await r.json();
      console.log(j?.error ? '✖' : '✔', `${p.prov}:${String(p.key).slice(-6)}`, p.modelo, r.status,
        j?.error?.message?.slice(0, 80) ?? String(j?.choices?.[0]?.message?.content ?? '').slice(0, 40), Date.now() - t + 'ms');
    } catch (e) {
      console.log('✖', `${p.prov}:${String(p.key).slice(-6)}`, e.message);
    }
  }
  return { groq, openrouter };
}

/** Transcribe un fichero de audio. */
export async function transcribirFichero(archivo, opciones = {}) {
  const ext = extname(archivo).slice(1).toLowerCase();
  const r = await transcribirGratis(readFileSync(archivo), {
    nombre: basename(archivo),
    idioma: opciones.idioma ?? '',
    tipo: TIPOS_AUDIO[ext] ?? 'application/octet-stream',
    ...opciones,
  });
  return r;
}

/** El CLI: `probar` | `transcribir <archivo>`. */
export async function main(argv = []) {
  const orden = argv[0];
  if (orden === 'probar') { await probar(); return 0; }
  if (orden === 'transcribir') {
    const archivo = argv[1];
    if (!archivo) { console.error('uso: ... transcribir <archivo> [--idioma es]'); return 2; }
    const i = argv.indexOf('--idioma');
    const r = await transcribirFichero(archivo, { idioma: i > 0 ? argv[i + 1] : '' });
    console.log(JSON.stringify(r));
    return 0;
  }
  console.error('uso: ... probar | transcribir <archivo> [--idioma es]');
  return 2;
}

// Solo si se ejecuta directamente (no cuando se importa).
if (typeof process !== 'undefined' && process.argv?.[1] && /cli\.mjs$/.test(process.argv[1])) {
  process.exitCode = await main(process.argv.slice(2));
}
