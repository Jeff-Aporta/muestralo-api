// @contexto AGENTS.md · agents/scripts/README.md
/**
 * cooldown-no-se-salta.ts — LA PUERTA: el cooldown de las pruebas no se salta jamás.
 *
 * Este API no tiene memoria de cooldown (su batería corre entera y en verde), pero la REGLA es del
 * ecosistema entero: pedir el salto se RECHAZA, con un mensaje claro y un código de salida distinto de
 * cero, en vez de dejar la impresión de que `--sin-cooldown` o `TEST_COOLDOWN=0` apagan algo.
 *
 *   deno run -A agents/scripts/cooldown-no-se-salta.ts                    # nada raro: código 0
 *   deno run -A agents/scripts/cooldown-no-se-salta.ts --sin-cooldown     # código 2
 *   TEST_COOLDOWN=0 deno run -A agents/scripts/cooldown-no-se-salta.ts   # código 2
 */

/** El mensaje: el mismo en todas las puertas, para que se reconozca. */
export const MENSAJE_NO_SE_SALTA =
  "El cooldown no se salta jamás: lo que pasó en verde hace poco se pausa y vuelve a probarse cuando vence; un rojo corre siempre. Quita --sin-cooldown y TEST_COOLDOWN=0.";

/** ¿Alguien ha pedido saltar el cooldown? (el flag o la variable). */
export function pideSaltarCooldown(args: string[], env: Record<string, string | undefined>): boolean {
  if (args.includes("--sin-cooldown")) return true;
  return env["TEST_COOLDOWN"] === "0";
}

/** La puerta: si piden el salto, lo dice y sale con 2. Si no, sigue con lo suyo. */
export function puertaCooldown(args: string[] = Deno.args, env: Record<string, string | undefined> = Deno.env.toObject()): void {
  if (!pideSaltarCooldown(args, env)) return;
  console.error(MENSAJE_NO_SE_SALTA);
  Deno.exit(2);
}

if (import.meta.main) puertaCooldown();
