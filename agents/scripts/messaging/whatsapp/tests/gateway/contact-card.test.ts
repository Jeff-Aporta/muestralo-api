/** W-WPP-CONTACTO: la tarjeta de contacto lleva lo que Meta exige para aceptarla. */
import { assertEquals } from "@std/assert";
import { bodyContact } from "../../src/gateway/graph.ts";

Deno.test("la tarjeta lleva nombre completo y de pila, y el numero con y sin formato", () => {
  const { contacts } = bodyContact("573001112233", "Rio Go 24", ["57 323 917 9004", "3001112233"]) as { contacts: unknown };
  assertEquals(contacts, [{
    name: { formatted_name: "Rio Go 24", first_name: "Rio Go 24" },
    phones: [{ phone: "+573239179004", type: "CELL", wa_id: "573239179004" }, { phone: "3001112233", type: "CELL" }],
  }]);
});
