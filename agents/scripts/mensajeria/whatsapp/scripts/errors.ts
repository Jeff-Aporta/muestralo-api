/**
 * Vuelca la cola local de errores (mismo esquema que el plugin `errores` de DER).
 *
 *   deno task errores
 *
 * Los errores que el bot registra cuando no hay API de api-crm (o si esta falla) quedan aquí: los atiende
 * el solucionador (el sub-agente de soporte) y luego se marcan como atendidos.
 */
import { cargarConfig } from "../src/core/config.ts";
import { cargarSecretos } from "../src/core/config.ts";
import { crearColaErrores } from "../src/core/errors.ts";

const cfg = cargarConfig(cargarSecretos());
const cola = crearColaErrores(cfg.archivoErrores);
const errores = await cola.listar();
if (!errores.length) {
  console.log("no hay errores anotados");
} else {
  console.log(JSON.stringify(errores, null, 2));
}
