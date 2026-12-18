/** Firma de Meta: válida, manipulada, sin secreto/cabecera y la variante con unicode escapado. */
import { assert } from "@std/assert";
import { assertFalse } from "@std/assert";
import { escaparUnicode } from "../../src/gateway/signature.ts";
import { firmaValida } from "../../src/gateway/signature.ts";
import { firmar } from "../../src/gateway/signature.ts";

Deno.test("firma: válida pasa; cuerpo manipulado, otro secreto o cabecera rota no", async () => {
  const cuerpo = JSON.stringify({ entry: [{ id: "1" }] });
  const f = await firmar(cuerpo, "secreto");
  assert(await firmaValida(cuerpo, f, "secreto"));
  assertFalse(await firmaValida(cuerpo + " ", f, "secreto"));
  assertFalse(await firmaValida(cuerpo, f, "otro"));
  assertFalse(await firmaValida(cuerpo, "sha256=zz", "secreto"));
  assertFalse(await firmaValida(cuerpo, null, "secreto"));
});

Deno.test("firma: sin App Secret configurado NUNCA se acepta (no hay modo abierto)", async () => {
  const cuerpo = "{}";
  assertFalse(await firmaValida(cuerpo, await firmar(cuerpo, "x"), ""));
});

Deno.test("firma: Meta firma con el unicode escapado; el crudo con UTF-8 literal también valida", async () => {
  const crudo = '{"texto":"¿cuánto?"}';
  const escapado = escaparUnicode(crudo);
  assert(escapado.includes("\\u00bf"));
  assert(await firmaValida(crudo, await firmar(escapado, "s"), "s"));
});
