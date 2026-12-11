#!/usr/bin/env -S deno run -A
/**
 * ARRANCAR CON LA BD DEL CHAT CONECTADA.
 *
 * QUÉ ES: el envoltorio que conecta la base de la conversación y deja al bot funcionando con ella.
 * El bot no escribe nunca en la base directamente: publica por la interfaz que deja la conexión
 * (el motor la usa).
 *
 * POR QUÉ EXISTE (fallo real de noviembre de 2026): el bot se arrancaba directamente y este
 * envoltorio no se ejecutaba NUNCA: la base se llenaba a cero y no se veía por qué (el fallo se comía
 * en silencio). Por eso ahora:
 *   · el bot también sabe conectarse solo (si nadie lo ha hecho antes), y
 *   · si la base no se puede abrir, se dice en el log y queda escrito en `bd-estado.json`.
 *
 * Uso:
 *   deno task chat-bd                # conecta la base y arranca el bot
 *   deno task chat-bd --conectar     # solo conecta la base y comprueba que abre (y sale)
 */
import { arrancarRespaldo, conectarBdChat, resolverBdChat } from "../src/bd-conectar.ts";

const soloConectar = Deno.args.includes("--conectar");

const rutas = resolverBdChat();
console.error(`[bd] nodo: ${rutas.rutas.nodo} · base: ${rutas.ruta}`);

const bd = await conectarBdChat({ log: (m) => console.error(m) });
if (!bd) {
  console.error("[bd] el bot arranca SIN la BD del chat: la conversación solo quedará en el historial.jsonl");
  if (soloConectar) Deno.exit(1);
} else {
  console.error(`[bd] la conversación está en el plugin de DER: ${rutas.ruta}`);
}

// El respaldo de lo que falte del historial (idempotente) va en segundo plano: el bot ya está
// contestando mientras entra el retraso.
arrancarRespaldo(bd, { log: (m) => console.error(m) });

if (soloConectar) {
  await bd?.close();
  Deno.exit(0);
}

// El bot: se importa DESPUÉS, para que encuentre la base ya conectada.
const bot = new URL("../scripts/iniciar.ts", import.meta.url).href;
try {
  await import(bot);
} catch (e) {
  console.error("[bd] el bot no arrancó: " + (e instanceof Error ? e.message : String(e)));
  try {
    await bd?.close();
  } catch {
    // nada
  }
  Deno.exit(1);
}
