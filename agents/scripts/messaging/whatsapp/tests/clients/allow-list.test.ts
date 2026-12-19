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
import { LIST_BLANCA, routePermitted } from "../../src/payments/crm-api.ts";


/** Los ficheros `.ts` del arbol (el codigo se agrupa por dominio en subcarpetas): el barrido entra en todas. */
async function* ficherosTs(directorio: string): AsyncGenerator<string> {
  for await (const f of Deno.readDir(directorio)) {
    const path = join(directorio, f.name);
    if (f.isDirectory) {
      yield* ficherosTs(path);
      continue;
    }
    if (f.name.endsWith(".ts")) yield path;
  }
}

Deno.test("lista blanca: consultas y altas pasan; modificar o borrar no", () => {
  assert(routePermitted("GET", "/pedidos/PED-1"));
  assert(routePermitted("POST", "/pedidos"));
  assert(routePermitted("POST", "/pagos/asistente/crear-link"));
  assert(routePermitted("GET", "/catalogo/items?pagina=2&q=pizza"));
  assert(!routePermitted("DELETE", "/pedidos/PED-1"), "no se borra un pedido");
  assert(!routePermitted("PATCH", "/pedidos/PED-1"), "no se modifica un pedido");
  assert(!routePermitted("PUT", "/pedidos/PED-1"), "no se reemplaza un pedido");
  assert(!routePermitted("POST", "/pedidos/PED-1/cancelar"), "una ruta fuera de la lista no sale");
  assert(!routePermitted("GET", "/admin/usuarios"), "ni siquiera una consulta fuera de la lista");
});

Deno.test("lista blanca: solo GET y POST, salvo la excepción del nombre (PUT de la propia persona)", () => {
  const others = LIST_BLANCA.filter((r) => r.metodo !== "GET" && r.metodo !== "POST");
  assertEquals(others.length, 1, "una sola excepción");
  assert(others[0]!.ruta.test("/sistema/usuarios/573100000000"));
});

Deno.test("lista blanca: cada llamada a api-crm del código está en la lista", async () => {
  const src = fromFileUrl(new URL("../../src", import.meta.url));
  const call = /pedir\(\s*([`"])(.*?)\1\s*(?:,\s*\{([^}]*)\})?/g;
  let views = 0;
  for await (const f of ficherosTs(src)) {
    const text = await Deno.readTextFile(f);
    for (const m of text.matchAll(call)) {
      // Las partes variables (`${…}`) se cambian por un valor de ejemplo.
      const route = m[2]!.replace(/\$\{[^}]+\}/g, "X1");
      // Solo las rutas de api-crm (relativas): `graph.ts` tiene su propio `pedir` hacia Meta (otra cosa).
      if (!route.startsWith("/")) continue;
      const method = /metodo:\s*"([A-Z]+)"/.exec(m[3] ?? "")?.[1] ?? "GET";
      assert(routePermitted(method, route), `${f}: ${method} ${route} no está en la lista blanca`);
      views++;
    }
  }
  assert(views >= 20, `el barrido encontró las llamadas (${views})`);
});
