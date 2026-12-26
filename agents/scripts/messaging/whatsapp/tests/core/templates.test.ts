/**
 * PLANTILLAS FUERA DE LA VENTANA DE 24 h (W-3).
 *
 * Fuera de la ventana solo se puede escribir con una plantilla aprobada en Meta. Sin plantilla, el aviso
 * NO se manda (queda en cola: el pago está cobrado y el cliente tiene que enterarse).
 *
 * NADA DE RED REAL: el envío a Meta es un doble que anota.
 *
 *   deno task test
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";
import { createQueue } from "../../src/core/queue.ts";
import { createGateway } from "../../src/gateway/gateway.ts";
import { loadApps } from "../../src/gateway/apps.ts";
import { fromFileUrl } from "@std/path";
import { cuerpoPlantilla } from "../../src/gateway/traductor.ts";
import { decide } from "../../src/gateway/graph.ts";
import { isFailureFromTemplate } from "../../src/gateway/graph.ts";
import { extrasGateway } from "../gateway/_helpers.ts";
import type { AppDef } from "../../src/core/schemas.ts";
import type { Dispatch } from "../../src/core/schemas.ts";

// La carpeta de las apps la resuelve el producto (así la prueba no depende de la ruta).
// Las apps no están en este repo (cada app vive en su repo): la de la plantilla es un FIXTURE.
const RAIZ = fromFileUrl(new URL("../fixtures/apps", import.meta.url));
const PH = "111111111111111";
const PHONE = "573100000000";

const OK = (): Dispatch => ({ ok: true, wamid: "wamid.OK", error: null, codigo: null, intentos: 1, reintentable: false });

const APP_WITH_TEMPLATE: AppDef = {
  slug: "demo",
  nombre: "App de ejemplo",
  descripcion: "",
  telefonos: [PH],
  perfil: "dsh-whatsapp-publico",
  personalidad: "",
  carpeta: "",
  capacidades: [],
  idioma: "es",
  autorespuesta: true,
  activo: true,
  duenos: [],
  plantillaFueraVentana: { nombre: "aviso_pago_confirmado", idioma: "es", categoria: "UTILITY" },
  contrato: "# Contrato",
  iapp: "demo",
  api: true,
};
const APP_WITHOUT_TEMPLATE: AppDef = { ...APP_WITH_TEMPLATE, plantillaFueraVentana: null };

/** El gateway con una app (con o sin plantilla) y un número: sin ventana abierta (nadie ha escrito). */
async function montarGateway(options: { app?: AppDef; plantillas?: boolean } = {}) {
  const extras = await extrasGateway({ plantillas: options.plantillas ?? true });
  const cfg = extras.cfg;
  const db = sqliteDatabase();
  const wa = createWhatsapp({
    db,
    cfg: {
      apps: [{ slug: "demo", nombre: "App de ejemplo", perfil: "dsh-whatsapp-publico", contrato: "# Contrato" }],
      numeros: [{ iphone: PH, app: "demo" }],
    },
  });
  await wa.seed();
  const sent: { iphone: string; cuerpo: Record<string, unknown> }[] = [];
  const gw = createGateway({
    ...extras,
    cfg,
    wa,
    apps: [options.app ?? APP_WITH_TEMPLATE],
    cola: createQueue(2),
    enviar: (iphone, body) => {
      sent.push({ iphone, cuerpo: body });
      return Promise.resolve(OK());
    },
    cortesia: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
    bot: () => Promise.resolve("hola"),
  });
  return { gw, cfg, enviados: sent, db };
}

Deno.test("W-3: fuera de la ventana de 24 h, si la app tiene plantilla, sale la plantilla", async () => {
  const { gw, enviados: sent, db } = await montarGateway();
  const ok = await gw.avisar(PHONE, "demo", "Tu pago está aprobado");
  assertEquals(ok, true, "el aviso sale (como plantilla)");
  assertEquals(sent.length, 1);
  assertEquals(sent[0]?.iphone, PH);
  assertEquals(sent[0]?.cuerpo["type"], "template");
  const t = sent[0]?.cuerpo["template"] as { name: string; language: { code: string } };
  assertEquals(t.name, "aviso_pago_confirmado");
  assertEquals(t.language.code, "es");
  await db.destroy();
});

Deno.test("W-3: fuera de la ventana y SIN plantilla no se manda nada (el aviso queda en cola)", async () => {
  const { gw, enviados: sent, db } = await montarGateway({ app: APP_WITHOUT_TEMPLATE });
  const ok = await gw.avisar(PHONE, "demo", "Tu pago está aprobado");
  assertEquals(ok, false, "sin plantilla no se puede escribir");
  assertEquals(sent.length, 0, "no sale ningún mensaje");
  await db.destroy();
});

Deno.test("W-3: con WA_PLANTILLAS=0 no sale nada (las plantillas están desactivadas)", async () => {
  const { gw, enviados: sent, db } = await montarGateway({ plantillas: false });
  const ok = await gw.avisar(PHONE, "demo", "Tu pago está aprobado");
  assertEquals(ok, false);
  assertEquals(sent.length, 0);
  await db.destroy();
});

Deno.test("W-3: la plantilla lleva sus parámetros ({{1}}, {{2}}…)", () => {
  const body = cuerpoPlantilla(PHONE, "aviso_pago_confirmado", "es", ["E1_P2_abc"]);
  assertEquals(body["type"], "template");
  const t = body["template"] as { name: string; components: { type: string; parameters: { type: string; text: string }[] }[] };
  assertEquals(t.name, "aviso_pago_confirmado");
  assertEquals(t.components.length, 1);
  assertEquals(t.components[0]?.parameters[0]?.text, "E1_P2_abc");
});

Deno.test("W-3: la app de negocio declara su plantilla fuera de ventana (con su categoría)", () => {
  // Las apps no están en este repo: la que declara la plantilla es un FIXTURE (`tests/fixtures/apps/`).
  const apps = loadApps(RAIZ);
  const withBusiness = apps.find((a) => a.slug === "test-app")!;
  assert(withBusiness.plantillaFueraVentana, "la app con negocio declara la plantilla");
  assertEquals(withBusiness.plantillaFueraVentana?.nombre, "aviso_pago_confirmado");
  assertEquals(withBusiness.plantillaFueraVentana?.idioma, "es");
  assertEquals(withBusiness.plantillaFueraVentana?.categoria, "UTILITY");
});

Deno.test("W-3: los errores de plantilla de Meta no se reintentan (son de configuración)", () => {
  for (const code of [132000, 132001, 132005, 132007]) {
    assert(isFailureFromTemplate(code), String(code));
    assertEquals(decide(code, 400, 1).reintentar, false, String(code));
  }
  assertEquals(isFailureFromTemplate(131047), false, "el de la ventana no es de plantilla");
});
