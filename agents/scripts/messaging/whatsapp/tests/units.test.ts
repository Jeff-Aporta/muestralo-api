/**
 * W-WPP-UNITS: ninguna unidad del bot puede apuntar a una ruta que no exista en el repo.
 *
 * QUÉ GARANTIZA: si se renombra una carpeta o un fichero que usa un servicio (por ejemplo `src/core/index.ts`),
 * la unidad tiene que actualizarse en el MISMO cambio. Sin esto, el servicio arranca y cae en silencio (CHDIR
 * invalido) y los mensajes de los clientes dejan de llegar sin que nadie lo note.
 */
import { assertEquals } from "@std/assert";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { comprobarUnidades } from "../infra/check-units.mjs";

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, "..", "..", "..", "..", "..");
const CARPETA_UNIDADES = join(RAIZ, "agents", "scripts", "messaging", "whatsapp", "infra");

Deno.test("las unidades del bot apuntan a rutas que existen en el repo", () => {
  const fallos = comprobarUnidades({ raiz: RAIZ, carpeta: CARPETA_UNIDADES });
  assertEquals(fallos, [], `unidades con rutas rotas:\n${fallos.join("\n")}`);
});
