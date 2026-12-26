/** W-WPP-CONTACTO: la tarjeta de contacto lleva lo que Meta exige para aceptarla. */
import { assertEquals } from "@std/assert";
import { aMeta } from "../../src/gateway/traductor.ts";

Deno.test("la tarjeta lleva nombre completo y de pila, y el numero con y sin formato", () => {
  const salida = aMeta({ contactos: [{ nombre: "Rio Go 24", telefono: "57 300 000 1002" }, { nombre: "Rio Go 24", telefono: "3000001001" }] }, "573000001001");
  if (!salida.ok) throw new Error(salida.error);
  const { contacts } = salida.envios[0]!.cuerpo as { contacts: unknown };
  assertEquals(contacts, [{
    name: { formatted_name: "Rio Go 24", first_name: "Rio Go 24" },
    phones: [{ phone: "+573000001002", type: "CELL", wa_id: "573000001002" }, { phone: "3000001001", type: "CELL" }],
  }]);
});
