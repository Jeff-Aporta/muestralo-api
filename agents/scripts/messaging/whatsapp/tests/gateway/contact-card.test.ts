/** W-WPP-CONTACTO: la tarjeta de contacto lleva lo que Meta exige para aceptarla. */
import { assertEquals } from "@std/assert";
import { bodyContact } from "../../src/gateway/graph.ts";

Deno.test("la tarjeta lleva nombre completo y de pila, y el numero con y sin formato", () => {
  const { contacts } = bodyContact("573000001001", "Rio Go 24", ["57 300 000 1002", "3000001001"]) as { contacts: unknown };
  assertEquals(contacts, [{
    name: { formatted_name: "Rio Go 24", first_name: "Rio Go 24" },
    phones: [{ phone: "+573000001002", type: "CELL", wa_id: "573000001002" }, { phone: "3000001001", type: "CELL" }],
  }]);
});
