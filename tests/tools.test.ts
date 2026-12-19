/**
 * tools.test.ts — LAS HERRAMIENTAS DE LOS AGENTES (`get`, `insert`, `update`) sobre controllers de DER.
 *
 * Con SQLite en memoria y un plugin de prueba (pedidos y citas). Se comprueba: que se lee, se crea y se modifica
 * por el controller; que el Zod de la entidad rechaza lo inválido; que la política del canal rechaza lo no permitido
 * y que una entidad que no es `administrable` no admite escrituras.
 */
import { assert, assertEquals } from "@std/assert";
import { autoincrement, listar, pk } from "@Jeff-Aporta/DER/src/00-common/banderas.ts";
import { createServer } from "@Jeff-Aporta/DER/src/02-controllers/server/plugin.ts";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { definitions, toolsOf, systemPlugin, validateCatalog } from "../src/index.ts";
import { ZRowCitation, ZOrderRow } from "./schemas.ts";

const db = sqliteDatabase(":memory:");

/** Plugin de prueba: pedidos y citas editables, y un catálogo de solo lectura. */
const store = createServer({
  name: "tienda",
  entities: {
    pedido: {
      name: "tienda.pedido",
      singular: "pedido",
      plural: "pedidos",
      table: "t_pedidos",
      exposed: true,
      administrable: true,
      schema: {
        columns: {
          ipedido: { type: "int", pk, autoincrement },
          cliente: { type: "string", length: 80, nullable: false, listar },
          total: { type: "int", listar },
        },
      },
    },
    cita: {
      name: "tienda.cita",
      singular: "cita",
      plural: "citas",
      table: "t_citas",
      exposed: true,
      administrable: true,
      schema: {
        columns: {
          icita: { type: "int", pk, autoincrement },
          solicitud: { type: "string", length: 200, nullable: false },
          horario: { type: "string", length: 40 },
        },
      },
    },
    catalogo: {
      name: "tienda.catalogo",
      singular: "producto",
      plural: "productos",
      table: "t_productos",
      exposed: true,
      administrable: false,
      schema: {
        columns: {
          iproducto: { type: "int", pk, autoincrement },
          nombre: { type: "string", length: 80, nullable: false },
        },
      },
    },
  },
}, { db, env: {} });
for (const c of Object.values(store.controllers ?? {})) await c.seedTable();

const defs = definitions({ plugins: { tienda: store } });

Deno.test("sin política: se crea, se consulta y se modifica por el controller", async () => {
  const h = toolsOf(defs.controllers, defs.defs);
  const creado = await h.insert({ sistema: "tienda", entidad: "pedido", datos: { cliente: "Ana", total: 1500 } });
  assert(creado.ok, "no se creó");
  const row = ZOrderRow.parse(creado.fila);
  assertEquals(row.cliente, "Ana");

  const uno = await h.get({ sistema: "tienda", entidad: "pedido", pks: { ipedido: row.ipedido } });
  assert(uno.ok);
  assertEquals(uno.total, 1);

  const list = await h.get({ sistema: "tienda", entidad: "pedido", where: { cliente: "Ana" } });
  assert(list.ok);
  assertEquals(list.total, 1);

  const citation = await h.insert({
    sistema: "tienda",
    entidad: "cita",
    datos: { solicitud: "Revisión", horario: "10:00" },
  });
  assert(citation.ok);
  const ic = ZRowCitation.parse(citation.fila).icita;
  const movida = await h.update({
    sistema: "tienda",
    entidad: "cita",
    pks: { icita: ic },
    cambios: { horario: "15:30" },
  });
  assert(movida.ok);
  const movidaRow = ZRowCitation.parse(movida.fila);
  assertEquals(movidaRow.horario, "15:30");
  assertEquals(movidaRow.solicitud, "Revisión", "la modificación parcial conserva lo demás");
});

Deno.test("el Zod de la entidad rechaza lo inválido y no escribe", async () => {
  const h = toolsOf(defs.controllers, defs.defs);
  const mal = await h.insert({ sistema: "tienda", entidad: "pedido", datos: { total: 10 } });
  assertEquals(mal.ok, false);
  const inexistente = await h.update({
    sistema: "tienda",
    entidad: "cita",
    pks: { icita: 99999 },
    cambios: { horario: "09:00" },
  });
  assertEquals(inexistente.ok, false);
});

Deno.test("la política del canal rechaza lo que no permite, y lo no administrable no se escribe", async () => {
  const wpp = toolsOf(defs.controllers, defs.defs, {
    get: ["tienda.pedido", "tienda.catalogo"],
    insert: ["tienda.pedido", "tienda.catalogo"],
    update: ["tienda.cita"],
  });
  assert((await wpp.get({ sistema: "tienda", entidad: "pedido" })).ok);
  const withoutPermission = await wpp.get({ sistema: "tienda", entidad: "cita" });
  assertEquals(withoutPermission.ok, false);
  const catalogo = await wpp.insert({ sistema: "tienda", entidad: "catalogo", datos: { nombre: "X" } });
  assertEquals(catalogo.ok, false, "una entidad que no es administrable no admite escrituras");
  const noExiste = await wpp.get({ sistema: "tienda", entidad: "nada" });
  assertEquals(noExiste.ok, false);
});

Deno.test("la base también es un plugin: sistemaPlugin declara el catálogo y su Zod lo valida", () => {
  const routes = Object.values(systemPlugin.irregularPaths ?? {}).map((p) => p.path).sort();
  assertEquals(routes, [
    "catalogo",
    "catalogo/acciones",
    "catalogo/relaciones",
    "catalogo/sistemas",
    "catalogo/tablas",
  ]);
  const cat = validateCatalog(defs.catalogo);
  assert(cat.tablas.some((t) => t.nombre === "tienda.pedido"));
});

Deno.test("el alcance: el canal de cara al cliente solo ve y toca las filas de SU sesión", async () => {
  const admin = toolsOf(defs.controllers, defs.defs);
  const ajeno = await admin.insert({ sistema: "tienda", entidad: "pedido", datos: { cliente: "otro", total: 1 } });
  assert(ajeno.ok);
  const ipAjeno = ZOrderRow.parse(ajeno.fila).ipedido;

  const policy = {
    get: ["tienda.pedido"],
    insert: ["tienda.pedido"],
    update: ["tienda.pedido"],
    alcance: { "tienda.pedido": "cliente" },
  };
  const withoutSession = toolsOf(defs.controllers, defs.defs, policy);
  assertEquals(
    (await withoutSession.get({ sistema: "tienda", entidad: "pedido" })).ok,
    false,
    "con alcance se exige sesión",
  );

  const ana = toolsOf(defs.controllers, defs.defs, policy, { id: "Ana" });
  // el listado solo trae lo de Ana, aunque el filtro pida otra cosa
  const list = await ana.get({ sistema: "tienda", entidad: "pedido", where: { cliente: "otro" } });
  assert(list.ok);
  assert(
    list.filas.every((f) => ZOrderRow.parse(f).cliente === "Ana"),
    "el filtro del cliente no pisa el alcance",
  );
  // el pedido de otro, por su código: no aparece
  const delOther = await ana.get({ sistema: "tienda", entidad: "pedido", pks: { ipedido: ipAjeno } });
  assert(delOther.ok);
  assertEquals(delOther.total, 0);
  // al crear, el cliente queda fijado a la sesión (aunque mande otro)
  const mio = await ana.insert({ sistema: "tienda", entidad: "pedido", datos: { cliente: "otro", total: 5 } });
  assert(mio.ok);
  const mioRow = ZOrderRow.parse(mio.fila);
  assertEquals(mioRow.cliente, "Ana");
  // modificar uno ajeno se rechaza; cambiar la columna de alcance también
  const roba = await ana.update({
    sistema: "tienda",
    entidad: "pedido",
    pks: { ipedido: ipAjeno },
    cambios: { total: 0 },
  });
  assertEquals(roba.ok, false);
  const propio = mioRow.ipedido;
  const cambia = await ana.update({
    sistema: "tienda",
    entidad: "pedido",
    pks: { ipedido: propio },
    cambios: { cliente: "x" },
  });
  assertEquals(cambia.ok, false);
  const bien = await ana.update({
    sistema: "tienda",
    entidad: "pedido",
    pks: { ipedido: propio },
    cambios: { total: 9 },
  });
  assert(bien.ok);
});
