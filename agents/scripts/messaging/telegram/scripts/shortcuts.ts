#!/usr/bin/env -S deno run -A
/**
 * LA TABLA DE ATAJOS: verla y probarla.
 *
 * Para qué: la tabla de cortesías (`datos/shortcuts.json`) se puede ampliar **sin tocar el motor**. Con
 * esta herramienta se comprueba, antes de subir un cambio, que un patrón casa con lo que debe y que
 * NO casa con lo que no debe (una pregunta nunca es una cortesía).
 *
 * Uso:
 *   deno task atajos                     # la tabla que se está usando ahora
 *   deno task atajos -- texto "hola"     # ¿casa este texto con algún atajo?
 *   deno task atajos -- fichero <ruta>   # mirar otra tabla
 */
import { shortcut, candidatosTable, normaliza, tableShortcuts } from "../src/chat/shortcuts.ts";

/** Los argumentos de la línea de órdenes. */
function argumentos(): { texto: string | null; fichero: string | null } {
  const argv = Deno.args;
  let text: string | null = null;
  let fichero: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--texto" && argv[i + 1]) text = argv[++i];
    if (argv[i] === "--fichero" && argv[i + 1]) fichero = argv[++i];
  }
  return { texto: text, fichero };
}

const args = argumentos();

if (args.fichero) {
  // Se mira OTRA tabla (sin tocar la que se está usando): se lee el fichero a mano.
  const crudo = await Deno.readTextFile(args.fichero);
  const json = JSON.parse(crudo) as { patterns?: unknown };
  console.log(`Tabla de ${args.fichero}: ${Array.isArray(json.patterns) ? json.patterns.length : 0} patrones`);
  for (const p of (Array.isArray(json.patterns) ? json.patterns : []) as { id: string; regex: string }[]) {
    console.log(`  ${p.id}: ${p.regex}`);
  }
} else {
  console.log("Tablas de atajos que se buscan (en este orden):");
  for (const c of candidatosTable()) console.log(`  ${c}`);
  const table = tableShortcuts();
  console.log(`\nPatrones cargados: ${table.length}`);
  for (const p of table) console.log(`  ${p.id}: ${p.regex}`);
}

if (args.texto !== null) {
  const encontrado = shortcut(args.texto);
  console.log(`\nTexto: ${JSON.stringify(args.texto)}`);
  console.log(`Normalizado: ${JSON.stringify(normaliza(args.texto))}`);
  console.log(encontrado ? `Casa con: ${encontrado.id} -> ${encontrado.response}` : "No casa con ningún atajo");
}
