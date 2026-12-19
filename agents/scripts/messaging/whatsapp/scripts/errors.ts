/**
 * Vuelca la cola local de errores (mismo esquema que el plugin `errores` de DER).
 *
 *   deno task errores
 *
 * Los errores que el bot registra cuando no hay API de api-crm (o si esta falla) quedan aquí: los atiende
 * el solucionador (el sub-agente de soporte) y luego se marcan como atendidos.
 */
import { loadConfig } from "../src/core/config.ts";
import { loadSecrets } from "../src/core/config.ts";
import { createQueueErrors } from "../src/core/errors.ts";

const cfg = loadConfig(loadSecrets());
const queue = createQueueErrors(cfg.archivoErrores);
const errors = await queue.listar();
if (!errors.length) {
  console.log("no hay errores anotados");
} else {
  console.log(JSON.stringify(errors, null, 2));
}
