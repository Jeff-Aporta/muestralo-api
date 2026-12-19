/**
 * LOS ENLACES CORTOS Y EL CDN DEL BOT: lo que ve el cliente que abre el link de pago.
 *
 * Se prueba por HTTP (como lo ve el cliente): la página que resuelve el enlace corto, la redirección al destino
 * y los archivos que el bot publica por el CDN.
 *
 *   deno task test
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";
import { createAcortador } from "../../src/gateway/shortener.ts";
import { createQueue } from "../../src/core/queue.ts";
import { createGateway } from "../../src/gateway/gateway.ts";
import { createCdn } from "../../src/gateway/public.ts";
import type { Dispatch } from "../../src/core/schemas.ts";
import { extrasGateway } from "../gateway/_helpers.ts";

/** La URL directa de la pasarela (lo que NUNCA sale al cliente). */
const WOMPI = "https://checkout.wompi.co/l/LNK-1";
/** El número de la app de prueba. */
const PH = "1522115044307992";

/** Monta el bot con su acortador y su CDN (y una base en memoria). */
async function montar() {
  const extras = await extrasGateway();
  const db = sqliteDatabase();
  const wa = createWhatsapp({
    db,
    cfg: { apps: [{ slug: "demo", nombre: "App de ejemplo", perfil: "dsh-whatsapp-publico", contrato: "# Contrato" }], numeros: [{ iphone: PH, app: "demo" }] },
  });
  await wa.seed();
  const acortador = await createAcortador({ db, basePublica: "https://bot.ejemplo" });
  const cdn = createCdn({ db, carpeta: "public", prefijo: "wa" });
  const enviado = (): Dispatch => ({ ok: true, wamid: "wamid.1", error: null, codigo: null, intentos: 1, reintentable: false });
  const gw = createGateway({
    ...extras,
    cfg: extras.cfg,
    wa,
    apps: [],
    cola: createQueue(2),
    enviar: () => Promise.resolve(enviado()),
    cortesia: () => Promise.resolve(enviado()),
    bot: () => Promise.resolve("hola"),
    acortador,
    cdn,
  });
  return { db, gw, acortador };
}

Deno.test("enlaces: la página del bot resuelve el enlace corto (lee el fragmento y redirige)", async () => {
  const { db, gw } = await montar();
  const res = await gw.fetch(new Request("https://bot.ejemplo/"));
  assertEquals(res.status, 200);
  assert((res.headers.get("content-type") ?? "").includes("text/html"), "es una página");
  const html = await res.text();
  assert(html.includes("location.hash"), "la página lee el fragmento del enlace");
  await db.destroy();
});

Deno.test("enlaces: /url/{codigo} redirige al destino del enlace corto", async () => {
  const { db, gw, acortador } = await montar();
  const corto = await acortador.paraPago(WOMPI, { referencia: "LNK-1" });
  const res = await gw.fetch(new Request(`https://bot.ejemplo/url/${corto!.codigo}`));
  assertEquals(res.status, 302, "redirige");
  assertEquals(res.headers.get("location"), WOMPI, "al destino del enlace");
  await db.destroy();
});

Deno.test("enlaces: /url/{codigo}?json=1 dice el destino (y no gasta el enlace)", async () => {
  const { db, gw, acortador } = await montar();
  const corto = await acortador.paraPago(WOMPI, { referencia: "LNK-1" });
  const res = await gw.fetch(new Request(`https://bot.ejemplo/url/${corto!.codigo}?json=1`));
  assertEquals(res.status, 200);
  const data = await res.json();
  assertEquals(data.destino, WOMPI, "dice a dónde lleva");
  const despues = await gw.fetch(new Request(`https://bot.ejemplo/url/${corto!.codigo}`));
  assertEquals(despues.status, 302, "consultar no gastó el enlace");
  await db.destroy();
});

Deno.test("enlaces: un enlace que no existe da 404 (no redirige a nada)", async () => {
  const { db, gw } = await montar();
  const res = await gw.fetch(new Request("https://bot.ejemplo/url/ZZZZZZ?json=1"));
  assertEquals(res.status, 404);
  await db.destroy();
});

Deno.test("cdn: el bot publica sus archivos (con su ETag) y no deja salir de la carpeta", async () => {
  const { db, gw } = await montar();
  const res = await gw.fetch(new Request("https://bot.ejemplo/cdn/wa/resolver.html"));
  assertEquals(res.status, 200);
  assert((res.headers.get("content-type") ?? "").includes("text/html"), "con su tipo MIME");
  assert(res.headers.get("etag"), "con su ETag (para la caché)");
  const conEtag = await gw.fetch(new Request("https://bot.ejemplo/cdn/wa/resolver.html", { headers: { "if-none-match": res.headers.get("etag")! } }));
  assertEquals(conEtag.status, 304, "con el ETag ya descargado no se vuelve a mandar");
  const outside = await gw.fetch(new Request("https://bot.ejemplo/cdn/wa/..%2F..%2Fdeno.json"));
  assertEquals(outside.status, 400, "no se sale de la carpeta");
  await db.destroy();
});
