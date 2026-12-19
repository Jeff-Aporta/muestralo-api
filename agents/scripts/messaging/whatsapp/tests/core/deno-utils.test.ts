/**
 * EL MÓDULO COMPARTIDO `deno-utils` (repo público `Jeff-Aporta/deno-utils`): qué se comprueba (el QUÉ):
 * - el bot lee su fichero de entorno (`CLAVE=valor`) con el parser del módulo compartido (una sola
 *   implementación para todo el ecosistema): con `export`, con comillas, y los valores vacíos NO cuentan;
 * - la CONFIG la sigue poniendo el nodo: el espejo local (`WA_ENV_FILE`) es el valor por defecto de lo que
 *   falte en el entorno real, y el entorno real manda sobre el espejo;
 * - el PIN (repo + SHA) queda declarado: los módulos compartidos se consumen por CDN con el commit pineado
 *   (alias `@jeff-aporta/deno-utils/` del `deno.json`) y el repo NO guarda copias en `vendor/`.
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { loadConfig } from "../../src/core/config.ts";
import { readEnvironment } from "../../src/core/environment.ts";
import { readEnv } from "../../src/agent/dsh.ts";

Deno.test("entorno: el fichero del nodo da sus variables (con `export` y comillas); los vacíos no cuentan", async () => {
  const f = await Deno.makeTempFile();
  await Deno.writeTextFile(f, "# comentario\nexport A=1\nB=\"dos\"\nC=\nD='tres'\n");
  assertEquals(readEnvironment(f), { A: "1", B: "dos", D: "tres" });
  // El fichero del `dsh` se lee igual (misma puerta, no otra copia).
  assertEquals(readEnv(f), { A: "1", B: "dos", D: "tres" });
  // Sin fichero (o sin ruta) no hay variables: el bot sigue con sus valores por defecto.
  assertEquals(readEnvironment(""), {});
  assertEquals(readEnvironment("/no/existe/este/fichero.env"), {});
  await Deno.remove(f);
});

Deno.test("entorno: la config la pone el nodo (el espejo local es el valor por defecto; el entorno real manda)", async () => {
  const beforeFile = Deno.env.get("WA_ENV_FILE");
  const beforeVersion = Deno.env.get("WA_VERSION");
  const f = await Deno.makeTempFile();
  await Deno.writeTextFile(f, "WA_VERSION=v99.0\nWA_APP_GENERICA=mi-asistente\n");
  Deno.env.set("WA_ENV_FILE", f);
  try {
    const cfg = loadConfig({});
    assertEquals(cfg.version, "v99.0");
    assertEquals(cfg.appGenerica, "mi-asistente");
    // El entorno real manda sobre el espejo local.
    Deno.env.set("WA_VERSION", "v100.0");
    assertEquals(loadConfig({}).puerto > 0, true);
    assertEquals(loadConfig({}).version, "v100.0");
  } finally {
    if (beforeFile === undefined) Deno.env.delete("WA_ENV_FILE");
    else Deno.env.set("WA_ENV_FILE", beforeFile);
    if (beforeVersion === undefined) Deno.env.delete("WA_VERSION");
    else Deno.env.set("WA_VERSION", beforeVersion);
    await Deno.remove(f);
  }
});

Deno.test("deno-utils: el pin queda declarado (CDN con repo, SHA de 40 caracteres) y no hay copias en `vendor/`", async () => {
  const crudo = await Deno.readTextFile(new URL("../../deno.json", import.meta.url));
  const conf = JSON.parse(crudo) as { imports?: Record<string, string> };
  const alias = conf.imports?.["@jeff-aporta/deno-utils/"] ?? "";
  const pin = alias.match(/^https:\/\/cdn\.jsdelivr\.net\/gh\/Jeff-Aporta\/deno-utils@([0-9a-f]{40})\/$/);
  assert(pin !== null, `el módulo compartido se consume por CDN con pin por SHA: ${alias}`);
  // No hay carpeta `vendor/`: el módulo se consume por CDN (una sola implementación, no una copia por bot).
  let hayVendor = true;
  try {
    await Deno.stat(new URL("../../vendor", import.meta.url));
  } catch {
    hayVendor = false;
  }
  assertEquals(hayVendor, false, "este repo no guarda copias del módulo compartido");
});
