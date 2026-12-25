/**
 * El repo es PUBLICO: ningun fichero versionado lleva un telefono que parezca real ni una llave de proveedor. El aviso
 * dice donde esta, nunca el valor.
 */
import { assertEquals } from "@std/assert";

const PHONE = /(?<![\d.])(?:\+?57 ?)?(3[0-5]\d) ?(\d{3}) ?(\d{4})(?!\d)/g;
const KEY =
  /gsk_[A-Za-z0-9]{20,}|sk-or-v1-[a-f0-9]{20,}|\bEAA[A-Za-z0-9]{40,}|\b\d{8,10}:AA[\w-]{30,}|\bgh[pos]_\w{30,}|\bAKIA[A-Z0-9]{16}\b|\b(?:prv|pub)_prod_\w{16,}|-----BEGIN [A-Z ]*PRIVATE KEY/;

/** Inventado: empieza por 300000 o usa como mucho cuatro cifras distintas en las siete ultimas. */
const invented = (phone: string): boolean => phone.startsWith("300000") || new Set(phone.slice(3)).size <= 4;

function findingsOf(text: string): string[] {
  const phones = [...text.matchAll(PHONE)].map((m) => `${m[1]}${m[2]}${m[3]}`);
  return [...(phones.some((p) => !invented(p)) ? ["telefono"] : []), ...(KEY.test(text) ? ["llave"] : [])];
}

Deno.test("repo publico: ningun fichero versionado lleva telefonos reales ni llaves", async () => {
  const root = new URL("../", import.meta.url);
  const { stdout } = await new Deno.Command("git", { args: ["ls-files", "-z"], cwd: root }).output();
  const files = new TextDecoder().decode(stdout).split("\0").filter((f) => f && !/\.(sqlite|png|jpe?g|webp|ico|lock)$/.test(f));
  const found: string[] = [];
  for (const file of files) {
    const text = await Deno.readTextFile(new URL(encodeURI(file), root)).catch(() => "");
    text.split("\n").forEach((line, i) => findingsOf(line).forEach((kind) => found.push(`${file}:${i + 1} ${kind}`)));
  }
  assertEquals(files.length > 100, true, "git no devolvio la lista de ficheros");
  assertEquals(found, []);
});

Deno.test("repo publico: el detector ve un numero real, con y sin espacios, y deja pasar los inventados", () => {
  const real = ["312", "845", "6097"];
  assertEquals(findingsOf(`tel: "57${real.join("")}"`), ["telefono"]);
  assertEquals(findingsOf(`57 ${real.join(" ")}`), ["telefono"]);
  assertEquals(findingsOf(`gsk_${"a1".repeat(15)}`), ["llave"]);
  assertEquals(findingsOf('"573000001001" "3001111111"'), []);
});
