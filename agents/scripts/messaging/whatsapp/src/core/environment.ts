/**
 * EL ENTORNO DEL NODO: las variables de un fichero `CLAVE=valor` (el espejo local y el fichero del `dsh`).
 *
 * EL PARSER ES EL DEL MÓDULO COMPARTIDO (`parsearEnv` de `deno-utils/ia-gratis`, consumido por CDN con su pin
 * en el alias `@jeff-aporta/deno-utils/` del `deno.json` de este bot): una sola implementación para todo el
 * ecosistema, no una copia por bot.
 * Aquí solo queda lo que es de CADA NODO: qué fichero se lee y qué se hace con sus variables.
 *
 * LA REGLA DEL BOT (no del módulo): una variable SIN VALOR (`CLAVE=`) no cuenta, como si no estuviera (el
 * valor por defecto sigue mandando). Lo pone el bot porque es su config, no del módulo compartido.
 */
import { parsearEnv } from "@jeff-aporta/deno-utils/ia-gratis/mod.mjs";

/** Las variables `CLAVE=valor` de un fichero de entorno (vacío si no hay fichero). */
export function readEnvironment(route: string): Record<string, string> {
  if (!route) return {};
  let crudo = "";
  try {
    crudo = Deno.readTextFileSync(route);
  } catch {
    return {};
  }
  const output: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsearEnv(crudo))) {
    if (value === "") continue; // la regla del bot: sin valor, no cuenta
    output[key] = value;
  }
  return output;
}
