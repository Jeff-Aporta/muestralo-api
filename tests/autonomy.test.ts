/**
 * autonomy.test.ts — LAS CAPACIDADES DE LA APP, COMPROBADAS POR SCRIPT (brief 07).
 *
 * Lo que se comprueba (lo mínimo que corresponde a este encargo):
 *
 * - `agents/scripts/verify-autonomy.ts` corre SIN RED y devuelve un JSON con una línea por capacidad;
 * - la capacidad `salud` (local) y la `errores` (la bandeja, en solo lectura) están en verde: la app se sostiene
 *   sin que nadie mire nada;
 * - el código de salida dice lo mismo que el JSON (0 en verde, 1 si algo falla).
 *
 * Lo que NO se comprueba aquí: el gate de la cola 4399 (`herramientas/autonomia.mjs`, en el repo `dsh-agentes`),
 * que es el que mira la red y el resto de apps.
 */

import { assert, assertEquals } from "@std/assert";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ZOutputAutonomy } from "./schemas.ts";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");

Deno.test("el verificador de autonomía devuelve un JSON con las capacidades de la app", async () => {
  const r = await new Deno.Command(Deno.execPath(), {
    args: ["run", "-A", join(RAIZ, "agents/scripts/verify-autonomy.ts")],
    cwd: RAIZ,
    stdout: "piped",
    stderr: "piped",
  }).output();

  const output = new TextDecoder().decode(r.stdout);
  const json = ZOutputAutonomy.parse(JSON.parse(output));

  assertEquals(json.app, "muestralo-api");
  assert(json.capabilities.length >= 4, "debe comprobar al menos cuatro capacidades");
  for (const c of json.capabilities) {
    assert(typeof c.id === "string" && c.id.length > 0, "cada capacidad tiene su id");
    assert(typeof c.reason === "string" && c.reason.length > 0, `la capacidad ${c.id} dice su motivo`);
  }

  // La salud (local) y la bandeja: las dos se comprueban sin red y sin que nadie mire.
  const health = json.capabilities.find((c) => c.id === "salud");
  assert(health, "debe comprobar la salud");
  assert(health.ok, `la salud local debe estar en verde: ${health.reason}`);

  const errors = json.capabilities.find((c) => c.id === "errores");
  assert(errors, "debe comprobar la bandeja de errores");
  assert(errors.ok, `la bandeja debe estar drenada: ${errors.reason}`);

  // El código de salida es el veredicto.
  assertEquals(r.code, json.ok ? 0 : 1);
});
