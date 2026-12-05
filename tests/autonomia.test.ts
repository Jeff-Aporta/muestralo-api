/**
 * autonomia.test.ts — LAS CAPACIDADES DE LA APP, COMPROBADAS POR SCRIPT (brief 07).
 *
 * Lo que se comprueba (lo mínimo que corresponde a este encargo):
 *
 * - `agents/scripts/verificar-autonomia.mjs` corre SIN RED y devuelve un JSON con una línea por capacidad;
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

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Una capacidad tal y como la devuelve el verificador. */
type Capacidad = {
  id: string;
  ok: boolean;
  motivo: string;
  fichero?: string;
  linea?: number;
};

Deno.test("el verificador de autonomía devuelve un JSON con las capacidades de la app", async () => {
  const r = await new Deno.Command(Deno.execPath(), {
    args: ["run", "-A", join(RAIZ, "agents/scripts/verificar-autonomia.mjs")],
    cwd: RAIZ,
    stdout: "piped",
    stderr: "piped",
  }).output();

  const salida = new TextDecoder().decode(r.stdout);
  const json = JSON.parse(salida) as { app: string; verde: boolean; capacidades: Capacidad[] };

  assertEquals(json.app, "muestralo-api");
  assert(json.capacidades.length >= 4, "debe comprobar al menos cuatro capacidades");
  for (const c of json.capacidades) {
    assert(typeof c.id === "string" && c.id.length > 0, "cada capacidad tiene su id");
    assert(typeof c.motivo === "string" && c.motivo.length > 0, `la capacidad ${c.id} dice su motivo`);
  }

  // La salud (local) y la bandeja: las dos se comprueban sin red y sin que nadie mire.
  const salud = json.capacidades.find((c) => c.id === "salud");
  assert(salud, "debe comprobar la salud");
  assert(salud.ok, `la salud local debe estar en verde: ${salud.motivo}`);

  const errores = json.capacidades.find((c) => c.id === "errores");
  assert(errores, "debe comprobar la bandeja de errores");
  assert(errores.ok, `la bandeja debe estar drenada: ${errores.motivo}`);

  // El código de salida es el veredicto.
  assertEquals(r.code, json.verde ? 0 : 1);
});
