/**
 * LA LISTA BLANCA DEL CANAL: WhatsApp solo consulta (GET) y crea (POST). Nunca modifica ni borra.
 *
 * - `rutaPermitida` deja pasar lo de la lista y frena cualquier otra cosa (PATCH, DELETE, rutas nuevas).
 * - Barrido del código: cada llamada a api-crm que aparece en `src/` está en la lista. Si alguien añade una
 *   llamada nueva (o un UPDATE/DELETE), esta prueba falla hasta que se decida y se añada a la lista.
 *
 *   deno task test
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { LISTA_BLANCA, rutaPermitida } from "../../src/payments/crm-api.ts";

Deno.test("lista blanca: consultas y altas pasan; modificar o borrar no", () => {
  assert(rutaPermitida("GET", "/pedidos/PED-1"));
  assert(rutaPermitida("POST", "/pedidos"));
  assert(rutaPermitida("POST", "/pagos/asistente/crear-link"));
  assert(rutaPermitida("GET", "/catalogo/items?pagina=2&q=pizza"));
  assert(!rutaPermitida("DELETE", "/pedidos/PED-1"), "no se borra un pedido");
  assert(!rutaPermitida("PATCH", "/pedidos/PED-1"), "no se modifica un pedido");
  assert(!rutaPermitida("PUT", "/pedidos/PED-1"), "no se reemplaza un pedido");
  assert(!rutaPermitida("POST", "/pedidos/PED-1/cancelar"), "una ruta fuera de la lista no sale");
  assert(!rutaPermitida("GET", "/admin/usuarios"), "ni siquiera una consulta fuera de la lista");
});

Deno.test("lista blanca: solo GET y POST, salvo la excepción del nombre (PUT de la propia persona)", () => {
  const otras = LISTA_BLANCA.filter((r) => r.metodo !== "GET" && r.metodo !== "POST");
  assertEquals(otras.length, 1, "una sola excepción");
  assert(otras[0]!.ruta.test("/sistema/usuarios/573100000000"));
});

Deno.test("lista blanca: cada llamada a api-crm del código está en la lista", async () => {
  const src = fromFileUrl(new URL("../../src", import.meta.url));
  const llamada = /pedir\(\s*([`"])(.*?)\1\s*(?:,\s*\{([^}]*)\})?/g;
  let vistas = 0;
  for await (const f of Deno.readDir(src)) {
    if (!f.name.endsWith(".ts")) continue;
    const texto = await Deno.readTextFile(join(src, f.name));
    for (const m of texto.matchAll(llamada)) {
      // Las partes variables (`${…}`) se cambian por un valor de ejemplo.
      const ruta = m[2]!.replace(/\$\{[^}]+\}/g, "X1");
      // Solo las rutas de api-crm (relativas): `graph.ts` tiene su propio `pedir` hacia Meta (otra cosa).
      if (!ruta.startsWith("/")) continue;
      const metodo = /metodo:\s*"([A-Z]+)"/.exec(m[3] ?? "")?.[1] ?? "GET";
      assert(rutaPermitida(metodo, ruta), `${f.name}: ${metodo} ${ruta} no está en la lista blanca`);
      vistas++;
    }
  }
  assert(vistas >= 20, `el barrido encontró las llamadas (${vistas})`);
});
