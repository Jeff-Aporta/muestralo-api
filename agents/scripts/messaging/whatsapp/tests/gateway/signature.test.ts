/** Firma de Meta: válida, manipulada, sin secreto/cabecera y la variante con unicode escapado. */
import { assert } from "@std/assert";
import { assertFalse } from "@std/assert";
import { escaparUnicode } from "../../src/gateway/signature.ts";
import { signatureValida } from "../../src/gateway/signature.ts";
import { sign } from "../../src/gateway/signature.ts";

Deno.test("firma: válida pasa; cuerpo manipulado, otro secreto o cabecera rota no", async () => {
  const body = JSON.stringify({ entry: [{ id: "1" }] });
  const f = await sign(body, "secreto");
  assert(await signatureValida(body, f, "secreto"));
  assertFalse(await signatureValida(body + " ", f, "secreto"));
  assertFalse(await signatureValida(body, f, "otro"));
  assertFalse(await signatureValida(body, "sha256=zz", "secreto"));
  assertFalse(await signatureValida(body, null, "secreto"));
});

Deno.test("firma: sin App Secret configurado NUNCA se acepta (no hay modo abierto)", async () => {
  const body = "{}";
  assertFalse(await signatureValida(body, await sign(body, "x"), ""));
});

Deno.test("firma: Meta firma con el unicode escapado; el crudo con UTF-8 literal también valida", async () => {
  const crudo = '{"texto":"¿cuánto?"}';
  const escapado = escaparUnicode(crudo);
  assert(escapado.includes("\\u00bf"));
  assert(await signatureValida(crudo, await sign(escapado, "s"), "s"));
});
