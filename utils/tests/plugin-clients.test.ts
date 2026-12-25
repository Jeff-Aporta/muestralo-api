/**
 * EL PLUGIN DE CLIENTES: el DER de las personas que le compran a una app.
 *
 * Se comprueba el comportamiento observable: el alta idempotente por contacto, el reconocimiento por contacto
 * (sin cruzar apps), la ficha y los contextos por cliente.
 *
 *   deno task test
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { ZClientInput } from "../plugins/clients/schemas.ts";
import { createClients } from "../plugins/clients/server.ts";

/** Un teléfono de ejemplo (no real). */
const TEL = "573000001003";

/** Monta el plugin sobre una base en memoria. */
async function montar() {
  const db = sqliteDatabase();
  const clients = createClients({ db });
  await clients.seed();
  return { db, clientes: clients };
}

Deno.test("plugin clientes: registrar es idempotente por contacto y no duplica al cliente", async () => {
  const { db, clientes: clients } = await montar();
  const a = await clients.registrar({ iapp: "tienda", nombre: "Ana", contacto: { canal: "wpp", valor: TEL } });
  const b = await clients.registrar({ iapp: "tienda", nombre: "Ana Pérez", contacto: { canal: "wpp", valor: TEL } });
  assertEquals(b.icliente, a.icliente, "el mismo contacto es el mismo cliente");
  assertEquals(b.nombre, "Ana Pérez", "y se actualiza lo que cambió");
  const ficha = await clients.ficha(a.icliente);
  assertEquals(ficha?.contactos.length, 1, "sin contactos duplicados");
  await db.destroy();
});

Deno.test("plugin clientes: el contacto reconoce al cliente, pero nunca cruza de una app a otra", async () => {
  const { db, clientes: clients } = await montar();
  const a = await clients.registrar({ iapp: "tienda", nombre: "Ana", contacto: { canal: "wpp", valor: TEL } });
  assertEquals((await clients.porContacto("tienda", "wpp", TEL))?.icliente, a.icliente);
  assertEquals(await clients.porContacto("otra", "wpp", TEL), null, "en otra app no es cliente");
  assertEquals(await clients.porContacto("tienda", "tg", TEL), null, "por otro canal no es el mismo contacto");
  const another = await clients.registrar({ iapp: "otra", nombre: "Ana (otra)", contacto: { canal: "wpp", valor: TEL } });
  assert(another.icliente !== a.icliente, "el mismo teléfono en otra app es otro cliente");
  await db.destroy();
});

Deno.test("plugin clientes: los contextos se anotan por cliente y salen en su ficha", async () => {
  const { db, clientes: clients } = await montar();
  const a = await clients.registrar({ iapp: "tienda", nombre: "Ana" });
  await clients.anotarContexto({ icliente: a.icliente, tipo: "resumen", texto: "Pide siempre sin cebolla" });
  const ficha = await clients.ficha(a.icliente);
  assertEquals(ficha?.contextos.map((c) => c.tipo), ["resumen"]);
  await assertRejects(() => clients.anotarContexto({ icliente: "no-existe", tipo: "nota", texto: "x" }));
  assertEquals(await clients.ficha("no-existe"), null);
  await db.destroy();
});

Deno.test("plugin clientes: lo que no valida no se guarda", async () => {
  const { db, clientes: clients } = await montar();
  await assertRejects(() => clients.registrar({ iapp: "", nombre: "X" }));
  await assertRejects(() => clients.registrar({ iapp: "t", nombre: "X", contacto: { canal: "wpp", valor: "" } }));
  const canalInvalido = { iapp: "t", nombre: "X", contacto: { canal: "paloma", valor: "1" } };
  assert(!ZClientInput.safeParse(canalInvalido).success, "un canal que no existe no valida");
  await db.destroy();
});
