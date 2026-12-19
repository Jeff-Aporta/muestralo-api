/**
 * casos.test.ts — los CASOS BASE de inconsistencia de `muestralo-api`: una prueba por invariante.
 *
 * Lo que se comprueba (el QUÉ, no el CÓMO):
 *
 * - cada invariante VE el estado roto (la fila que la rompe) y NO ve nada en el estado sano;
 * - la misma invariante sobre el mismo objeto da la misma huella (la que deduplica los errores).
 *
 * Los detectores son PUROS (reciben filas, devuelven violaciones): aquí se llaman con las filas que los rompen.
 */
import { assert, assertEquals, assertExists } from "@std/assert";
import {
  entityWithoutTable,
  expiredTokenAccepted,
  healthApi,
  illegalPaymentTransition,
  openErrorQueue,
  permissionOutsideCatalog,
  pluginRegisteredNotLoaded,
  slowOperation,
  staleReplica,
} from "../../src/invariants/index.ts";

Deno.test("salud-api: ve el API que no contesta y el servicio parado; en estado sano no ve nada", () => {
  const roto = healthApi({ http: 503, servicio: "active" });
  assertEquals(roto.length, 1);
  assertExists(roto[0]);
  assertEquals(roto[0].caso, "salud-api");
  assertEquals(roto[0].objeto, "api");
  const parado = healthApi({ http: 200, servicio: "failed" });
  assertEquals(parado.length, 1);
  assertExists(parado[0]);
  assertEquals(parado[0].objeto, "servicio");
  assertEquals(healthApi({ http: 200, servicio: "active" }).length, 0);
});

Deno.test("plugin-registrado-pero-no-cargado: ve el plugin declarado que no está montado", () => {
  const declarados = [{ clave: "auth" }, { clave: "permisos" }];
  const cargados = [{ clave: "auth" }];
  const roto = pluginRegisteredNotLoaded(declarados, cargados);
  assertEquals(roto.length, 1);
  assertExists(roto[0]);
  assertEquals(roto[0].objeto, "permisos");
  assertEquals(pluginRegisteredNotLoaded(declarados, [{ clave: "auth" }, { clave: "permisos" }]).length, 0);
});

Deno.test("entidad-sin-tabla: ve la entidad declarada sin tabla en la base desplegada", () => {
  const declaradas = [{ tabla: "id_acciones", columnas: ["clave"] }];
  const roto = entityWithoutTable(declaradas, [{ tabla: "id_roles", columnas: ["irol"] }]);
  assertEquals(roto.length, 1);
  assertExists(roto[0]);
  assertEquals(roto[0].objeto, "id_acciones");
  assertEquals(entityWithoutTable(declaradas, [{ tabla: "id_acciones", columnas: ["clave"] }]).length, 0);
});

Deno.test("operacion-lenta: ve la operación abierta que pasó de su SLA", () => {
  const vencida = {
    id: "tk-1",
    titulo: "Cobrar la factura",
    estado: "pendiente",
    paso: "cobro",
    fhsla: "2026-12-18T10:00:00.000Z",
    bfinalizado: 0,
  };
  const roto = slowOperation([vencida], "2026-12-18T10:30:00.000Z");
  assertEquals(roto.length, 1);
  assertExists(roto[0]);
  assertEquals(roto[0].objeto, "tk-1");
  const dentro = slowOperation([{ ...vencida, fhsla: "2026-12-18T11:00:00.000Z" }], "2026-12-18T10:30:00.000Z");
  assertEquals(dentro.length, 0);
  const cerrada = slowOperation([{ ...vencida, bfinalizado: 1 }], "2026-12-18T10:30:00.000Z");
  assertEquals(cerrada.length, 0);
  const sinSla = slowOperation([{ ...vencida, fhsla: null }], "2026-12-18T10:30:00.000Z");
  assertEquals(sinSla.length, 0);
});

Deno.test("error-cola-abierta: ve el error que lleva más de una hora sin atender", () => {
  const viejo = {
    ierror: 7,
    titulo: "Fallo del servidor",
    estado: "pendiente",
    huella: "abc",
    fhcre: "2026-12-18T08:00:00.000Z",
    repeticiones: 1,
  };
  const roto = openErrorQueue([viejo], "2026-12-18T10:30:00.000Z", 60);
  assertEquals(roto.length, 1);
  assertExists(roto[0]);
  assertEquals(roto[0].objeto, "error 7");
  const reciente = openErrorQueue([{ ...viejo, fhcre: "2026-12-18T10:00:00.000Z" }], "2026-12-18T10:30:00.000Z", 60);
  assertEquals(reciente.length, 0);
  const atendido = openErrorQueue([{ ...viejo, estado: "resuelto" }], "2026-12-18T10:30:00.000Z", 60);
  assertEquals(atendido.length, 0);
});

Deno.test("token-de-sesion-vencido-aceptado: ve el token vencido que el API acepta", () => {
  const roto = expiredTokenAccepted({ url: "http://127.0.0.1:8432/api/catalogo/sistemas", estado: 200 });
  assertEquals(roto.length, 1);
  assertExists(roto[0]);
  assertEquals(roto[0].caso, "token-de-sesion-vencido-aceptado");
  assertEquals(expiredTokenAccepted({ url: "http://127.0.0.1:8432/api/catalogo/sistemas", estado: 401 }).length, 0);
});

Deno.test("permiso-fuera-de-catalogo: ve la clave de la matriz que no está en el catálogo", () => {
  const matriz = [{ irol: "admin", clave: "usuarios.rol" }, { irol: "admin", clave: "inventado.accion" }];
  const acciones = [{ clave: "usuarios.rol" }];
  const roto = permissionOutsideCatalog(matriz, acciones);
  assertEquals(roto.length, 1);
  assertExists(roto[0]);
  assertEquals(roto[0].objeto, "admin/inventado.accion");
  const soloCatalogo = permissionOutsideCatalog([{ irol: "admin", clave: "usuarios.rol" }], acciones);
  assertEquals(soloCatalogo.length, 0);
});

Deno.test("permiso-fuera-de-catalogo: el comodín de DER (`*`) no es una acción y no cuenta", () => {
  const matriz = [{ irol: "admin", clave: "*" }];
  assertEquals(permissionOutsideCatalog(matriz, [{ clave: "usuarios.rol" }]).length, 0);
});

Deno.test("pago-transicion-ilegal: ve la transición que no está en la tabla canónica", () => {
  const transiciones = { creado: ["pendiente", "aprobado"], pendiente: ["aprobado"], aprobado: ["anulado"] };
  const roto = illegalPaymentTransition([{ estadoAnterior: "aprobado", estado: "pendiente" }], transiciones);
  assertEquals(roto.length, 1);
  assertExists(roto[0]);
  assertEquals(roto[0].objeto, "aprobado>pendiente");
  const legal = illegalPaymentTransition([{ estadoAnterior: "pendiente", estado: "aprobado" }], transiciones);
  assertEquals(legal.length, 0);
  const desconocido = illegalPaymentTransition([{ estadoAnterior: "inventado", estado: "pendiente" }], transiciones);
  assertEquals(desconocido.length, 1);
});

Deno.test("replica-desfasada: ve la tabla desplegada a la que le faltan columnas del código", () => {
  const declaradas = [{ tabla: "id_acciones", columnas: ["clave", "grupo", "orden"] }];
  const desfasada = staleReplica(declaradas, [{ tabla: "id_acciones", columnas: ["clave", "grupo"] }]);
  assertEquals(desfasada.length, 1);
  assertExists(desfasada[0]);
  assertEquals(desfasada[0].objeto, "id_acciones");
  const alDia = staleReplica(declaradas, [{ tabla: "id_acciones", columnas: ["clave", "grupo", "orden", "sistema"] }]);
  assertEquals(alDia.length, 0);
});

Deno.test("la huella deduplica: la misma invariante sobre el mismo objeto da la misma huella", () => {
  const uno = entityWithoutTable([{ tabla: "id_acciones", columnas: [] }], [{ tabla: "id_roles", columnas: [] }]);
  const otro = entityWithoutTable([{ tabla: "id_acciones", columnas: [] }], [{ tabla: "id_roles", columnas: [] }]);
  assertExists(uno[0]);
  assertExists(otro[0]);
  assertEquals(uno[0].huella, otro[0].huella);
  assert(uno[0].huella.includes("entidad-sin-tabla"));
  assert(uno[0].huella.includes("id_acciones"));
});
