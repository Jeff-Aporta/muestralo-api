/**
 * EL CARGADOR DE APPS: lee `apps/<slug>/app.yml` + `contract.md` y arma la configuración del plugin.
 *
 * LAS APPS NO ESTÁN EN ESTE REPO: cada app vive en su repo (con su `root/`). Aquí se prueban con FIXTURES
 * sintéticos (`tests/fixtures/apps/`), que no son ninguna app real: el bot las carga de `WA_APPS_DIR`.
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { loadApps } from "../../src/gateway/apps.ts";
import { cfgOfPlugin } from "../../src/gateway/apps.ts";
import { promptOfApp } from "../../src/gateway/apps.ts";
import { fromFileUrl } from "@std/path";

// La carpeta de los fixtures (las apps de verdad están fuera del repo).
const RAIZ = fromFileUrl(new URL("../fixtures/apps", import.meta.url));

Deno.test("apps: cargan con su contrato y con la asignación inicial de sus números", () => {
  const apps = loadApps(RAIZ);
  assertEquals(apps.map((a) => a.slug), ["other", "test-app"], "las apps se leen en orden alfabético");
  const test = apps.find((a) => a.slug === "test-app")!;
  assertEquals(test.telefonos, ["3000000001"], "el número sale del app.yml");
  assertEquals(test.perfil, "dsh-whatsapp-minimax");
  assert(promptOfApp(test).includes("## Personalidad"), "el contrato se arma con la personalidad de la app");
});

Deno.test("apps: la asignación inicial sale del app.yml y el secrets.json la completa (app.yml manda)", () => {
  const apps = loadApps(RAIZ);
  const cfg = cfgOfPlugin(apps, {
    numeros: [
      { phone_number_id: "777", app: "no-existe", display_phone_number: "+57 300" },
      { phone_number_id: "3000000001", app: "no-existe" },
    ],
  });
  const mapa = Object.fromEntries(cfg.numeros.map((n) => [n.iphone, n.app]));
  assertEquals(mapa, { "3000000001": "test-app", "3000000002": "other" }, "el app.yml manda sobre el secrets.json");
  assertEquals(cfg.apps.length, 2);
});

Deno.test("apps: una app sin plantilla fuera de ventana se queda sin ella", () => {
  const apps = loadApps(RAIZ);
  const another = apps.find((a) => a.slug === "other")!;
  assertEquals(another.plantillaFueraVentana, null);
});
