/**
 * EL ACORTADOR DE ENLACES: lo que ve el cliente cuando paga.
 *
 * Lo que se comprueba es el COMPORTAMIENTO OBSERVABLE: el enlace que sale es corto (nunca el de la pasarela),
 * al abrirlo se redirige a su destino, un enlace que ya no sirve se dice (no se redirige a nada) y, si no se puede
 * acortar, no se inventa un enlace.
 *
 *   deno task test
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { codigoDeFragmento, crearAcortador, esEnlaceCorto } from "../../src/gateway/shortener.ts";

/** La URL directa de la pasarela (lo que NUNCA sale al cliente). */
const WOMPI = "https://checkout.wompi.co/l/LNK-1";
/** La base pública del bot. */
const BASE = "https://bot.ejemplo";

/** Monta el acortador sobre una base en memoria. */
async function montar(basePublica: string | null = BASE) {
  const db = sqliteDatabase();
  const acortador = await crearAcortador({ db, basePublica });
  return { db, acortador };
}

Deno.test("acortador: el enlace del pago sale corto y nunca es el de la pasarela", async () => {
  const { db, acortador } = await montar();
  const corto = await acortador.paraPago(WOMPI, { referencia: "LNK-1", iapp: "demo" });
  assert(corto, "se acorta el enlace");
  assert(!corto.url.includes("wompi.co"), "al cliente no se le da el enlace de la pasarela");
  assert(corto.url.startsWith(BASE), "el enlace corto es del bot");
  assert(corto.codigo.length > 0, "el enlace tiene un código");
  await db.destroy();
});

Deno.test("acortador: abrir el enlace corto redirige a su destino", async () => {
  const { db, acortador } = await montar();
  const corto = await acortador.paraPago(WOMPI, { referencia: "LNK-1" });
  const res = await acortador.abrir(corto!.codigo, new Request(`https://bot.ejemplo/url/${corto!.codigo}`));
  assertEquals(res.status, 302, "redirige al destino");
  assertEquals(res.headers.get("location"), WOMPI, "al destino del enlace");
  await db.destroy();
});

Deno.test("acortador: al crear otro enlace del mismo pago, el anterior deja de servir", async () => {
  const { db, acortador } = await montar();
  const primero = await acortador.paraPago(WOMPI, { referencia: "LNK-1" });
  const segundo = await acortador.paraPago("https://checkout.wompi.co/l/LNK-2", { referencia: "LNK-1" });
  assert(primero!.codigo !== segundo!.codigo, "son dos enlaces distintos");
  const viejo = await acortador.abrir(primero!.codigo, new Request(`https://bot.ejemplo/url/${primero!.codigo}`));
  assertEquals(viejo.status, 410, "el enlace viejo ya no sirve");
  const nuevo = await acortador.abrir(segundo!.codigo, new Request(`https://bot.ejemplo/url/${segundo!.codigo}`));
  assertEquals(nuevo.status, 302, "el nuevo sí sirve");
  await db.destroy();
});

Deno.test("acortador: un enlace que no existe da 404 y no redirige a nada", async () => {
  const { db, acortador } = await montar();
  const res = await acortador.abrir("ZZZZZZ", new Request("https://bot.ejemplo/url/ZZZZZZ"));
  assertEquals(res.status, 404);
  assertEquals(res.headers.get("location"), null, "no se redirige a ninguna parte");
  await db.destroy();
});

Deno.test("acortador: sin base pública no se acorta (antes que inventar, no se manda nada)", async () => {
  const { db, acortador } = await montar(null);
  assertEquals(await acortador.paraPago(WOMPI, { referencia: "LNK-1" }), null, "no hay enlace corto que mandar");
  await db.destroy();
});

Deno.test("acortador: el destino de un enlace se puede consultar sin gastarlo", async () => {
  const { db, acortador } = await montar();
  const corto = await acortador.paraPago(WOMPI, { referencia: "LNK-1" });
  const destino = await acortador.destino(corto!.codigo);
  assertEquals(destino?.destino, WOMPI, "se sabe a dónde lleva");
  const despues = await acortador.abrir(corto!.codigo, new Request(`https://bot.ejemplo/url/${corto!.codigo}`));
  assertEquals(despues.status, 302, "consultar no gastó el enlace");
  await db.destroy();
});

Deno.test("acortador: el código se lee del fragmento (#u-pago-000007) y el enlace se reconoce como corto", async () => {
  assertEquals(codigoDeFragmento("#u-pago-000007"), "000007");
  assertEquals(codigoDeFragmento("#u-000007"), "000007");
  assertEquals(codigoDeFragmento("000007"), "000007");
  assertEquals(esEnlaceCorto("https://bot.ejemplo#u-pago-000007"), true);
  assertEquals(esEnlaceCorto(WOMPI), false, "el enlace de la pasarela no es corto");
});
