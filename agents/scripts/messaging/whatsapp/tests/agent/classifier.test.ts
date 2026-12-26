/**
 * EL CLASIFICADOR LOCAL: el paso barato que decide la bifurcación SIN llamar a un modelo.
 *
 * El servicio de `127.0.0.1:8087` NUNCA se toca en las pruebas: todo va con un `fetch` falso. Se
 * comprueba que, cuando el clasificador local está seguro, la rama se elige sin llamar al modelo, y
 * que si no lo está (o no responde) se cae al modelo de siempre.
 *
 *   deno task test
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { createClassifierLocal } from "../../src/agent/classifier.ts";
import { createClientsStorage } from "../../src/clients/clients.ts";
import { createQueueErrors } from "../../src/core/errors.ts";
import { createEnrutador } from "../../src/agent/router.ts";
import { createAttemptsRegistry } from "../../src/core/attempts.ts";
import { createStorageOtp } from "../../src/clients/otp.ts";
import { createPending } from "../../src/core/pending.ts";
import { readRegistry } from "../../src/gateway/branches.ts";
import { createTracking } from "../../src/payments/tracking.ts";
import { guardianFalse, crmClientFalse } from "../gateway/_helpers.ts";
import { configOfTest } from "../gateway/_helpers.ts";
import { launcherFalse } from "../gateway/_helpers.ts";
import type { CtxRama } from "../../src/agent/router.ts";

/**
 * Un registro mínimo: la única rama NO tiene patrones, así que la única forma de llegar a ella es
 * el clasificador (ni las reglas ni las marcas).
 */
const MINIMAL_REGISTRY = [
  "charla:",
  "  modelo: nemo",
  "  perfil: dsh-whatsapp-publico",
  "clasificacion:",
  "  modelo: nemo",
  "  perfil: dsh-whatsapp-publico",
  "  activa: true",
  "  local_activo: true",
  "ramas:",
  "  - id: factura",
  "    titulo: Solicitud de factura",
  "    modelo: nemo",
  "    perfil: dsh-whatsapp-publico",
  "    canales: [whatsapp]",
  "    accion: solicitar_factura",
  "    api: true",
  "    iapp: demo",
].join("\n");

/** Un `fetch` falso que responde con el JSON dado. */
function fetchQueDevuelve(body: unknown, state = 200): typeof fetch {
  return async () => new Response(JSON.stringify(body), { status: state, headers: { "content-type": "application/json" } });
}

/** Un `fetch` falso que revienta (el servicio no está). */
const fetchQueFails: typeof fetch = async () => {
  throw new Error("conexión rechazada");
};

/** Un `fetch` falso que no contesta nunca (lo corta el `AbortSignal`). */
const fetchQueSeCuelga: typeof fetch = (_url, init) =>
  new Promise<Response>((_res, rechazar) => {
    init?.signal?.addEventListener("abort", () => rechazar(new DOMException("AbortError", "AbortError")));
  });

/** Monta el enrutador con el registro mínimo y el clasificador local con un `fetch` simulado. */
async function montar(fetchFalse: typeof fetch, timeoutMs = 200) {
  const dir = await Deno.makeTempDir();
  const cfg = configOfTest(dir);
  const registry = readRegistry(MINIMAL_REGISTRY);
  const launcher = launcherFalse();
  const crm = crmClientFalse();
  const enrutador = createEnrutador({
    guardian: guardianFalse(),
    cfg,
    registro: registry,
    lanzador: launcher,
    clasificador: createClassifierLocal({ url: "http://127.0.0.1:8087", timeoutMs, fetch: fetchFalse }),
    crm,
    errores: createQueueErrors(cfg.archivoErrores),
    otp: createStorageOtp(cfg.archivoOtp),
    pendientes: createPending(cfg.archivoPendientes),
    clientes: createClientsStorage(cfg.archivoClientes),
    roles: async () => "usuario",
    intentos: createAttemptsRegistry(cfg.archivoIntentos),
    seguimiento: createTracking(cfg.archivoSeguimiento),
    idioma: null,   // en estas pruebas no se mide el idioma (no se gasta un turno de modelo)
  });
  // El mensaje huele a bifurcación (tiene «pago») pero no casa con ninguna regla.
  const ctx = (text: string): CtxRama => ({
    canal: "whatsapp",
    texto: text,
    app: { slug: "demo", nombre: "App de ejemplo", perfil: "dsh-whatsapp-publico", personalidad: "", contrato: "# Contrato", iapp: "demo" },
    esDueno: false,
    telefono: "573100000000",
    iconversacion: "conv-1",
  });
  return { enrutador, lanzador: launcher, crm, ctx };
}

Deno.test("clasificador local: pregunta al servicio con la tarea, el texto y las etiquetas", async () => {
  const orders: { url: string; metodo: string; cuerpo: unknown }[] = [];
  const pedir: typeof fetch = async (url, init) => {
    orders.push({ url: String(url), metodo: init?.method ?? "", cuerpo: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(
      JSON.stringify({
        etiqueta: "pago",
        confianza: 0.71,
        probabilidades: { pago: 0.71, charla: 0.29 },
        umbral: 0.45,
        seguro: true,
        ms: 104.9,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  const classifier = createClassifierLocal({ url: "http://127.0.0.1:8087", timeoutMs: 200, fetch: pedir });
  const r = await classifier("quiero pagar", ["pago", "charla"]);
  assert(r, "el clasificador devuelve lo que dice el servicio");
  assertEquals(r.etiqueta, "pago");
  assertEquals(r.confianza, 0.71);
  assertEquals(r.seguro, true);
  assertEquals(r.umbral, 0.45);
  assertEquals(orders.length, 1);
  assertEquals(orders[0]?.url, "http://127.0.0.1:8087/clasificar");
  assertEquals(orders[0]?.metodo, "POST");
  assertEquals(orders[0]?.cuerpo, { tarea: "enrutador", texto: "quiero pagar", etiquetas: ["pago", "charla"] });
});

Deno.test("clasificador local: si el servicio falla, devuelve null y NO lanza", async () => {
  const classifier = createClassifierLocal({ url: "http://127.0.0.1:8087", timeoutMs: 200, fetch: fetchQueFails });
  assertEquals(await classifier("quiero pagar", ["pago", "charla"]), null);
});

Deno.test("clasificador local: si el servicio contesta mal, devuelve null", async () => {
  // Falta la confianza y el `seguro`: no encaja en el contrato.
  const classifier = createClassifierLocal({
    url: "http://127.0.0.1:8087",
    timeoutMs: 200,
    fetch: fetchQueDevuelve({ etiqueta: "pago" }),
  });
  assertEquals(await classifier("quiero pagar", ["pago", "charla"]), null);
  // El cuerpo ni siquiera es JSON.
  const roto: typeof fetch = async () => new Response("esto no es un JSON", { status: 200 });
  const other = createClassifierLocal({ url: "http://127.0.0.1:8087", timeoutMs: 200, fetch: roto });
  assertEquals(await other("quiero pagar", ["pago", "charla"]), null);
});

Deno.test("clasificador local: si el servicio no contesta, el corte lo deja en null", async () => {
  const classifier = createClassifierLocal({ url: "http://127.0.0.1:8087", timeoutMs: 20, fetch: fetchQueSeCuelga });
  assertEquals(await classifier("quiero pagar", ["pago", "charla"]), null);
});

Deno.test("enrutador: con el clasificador local seguro, la rama se elige SIN llamar al modelo", async () => {
  const { enrutador, lanzador: launcher, crm, ctx } = await montar(
    fetchQueDevuelve({
      etiqueta: "factura",
      confianza: 0.93,
      probabilidades: { factura: 0.93, charla: 0.07 },
      umbral: 0.45,
      seguro: true,
      ms: 8.1,
    }),
  );
  const r = await enrutador.enrutar(ctx("necesito el comprobante de mi pago"));
  assertEquals(r.rama, "factura", "la rama sale del clasificador local");
  assertEquals(launcher.lanzamientos.length, 0, "el clasificador local seguro evita el modelo");
  assert(crm.llamadas.some((c) => c.metodo === "solicitarFactura"), "la rama hace su acción de verdad");
});

Deno.test("enrutador: con el clasificador local seguro en «charla», la conversación sigue como charla", async () => {
  const { enrutador, lanzador: launcher, crm, ctx } = await montar(
    fetchQueDevuelve({ etiqueta: "charla", confianza: 0.88, probabilidades: { charla: 0.88 }, umbral: 0.45, seguro: true }),
  );
  const r = await enrutador.enrutar(ctx("necesito el comprobante de mi pago"));
  assertEquals(r.rama, null);
  assertEquals(r.motivo, "charla");
  assertEquals(launcher.lanzamientos.length, 0, "ni el modelo ni ninguna rama");
  assertEquals(crm.llamadas.length, 0, "ni la API: esto es charla");
});

Deno.test("enrutador: si el clasificador local no está seguro, se pregunta al modelo", async () => {
  const { enrutador, lanzador: launcher, ctx } = await montar(
    fetchQueDevuelve({ etiqueta: "factura", confianza: 0.31, umbral: 0.45, seguro: false }),
  );
  const r = await enrutador.enrutar(ctx("necesito el comprobante de mi pago"));
  assertEquals(launcher.clasificaciones.length, 1, "el respaldo es el modelo");
  assertEquals(launcher.clasificaciones[0]?.modelo, "nemo");
  assertEquals(r.rama, null, "el modelo simulado responde «charla»");
});

Deno.test("enrutador: si el clasificador local falla, se pregunta al modelo", async () => {
  const { enrutador, lanzador: launcher, ctx } = await montar(fetchQueFails);
  const r = await enrutador.enrutar(ctx("necesito el comprobante de mi pago"));
  assertEquals(launcher.clasificaciones.length, 1, "el respaldo es el modelo");
  assertEquals(r.rama, null);
});

Deno.test("enrutador: si el clasificador local se cuelga, se pregunta al modelo", async () => {
  const { enrutador, lanzador: launcher, ctx } = await montar(fetchQueSeCuelga, 20);
  const r = await enrutador.enrutar(ctx("necesito el comprobante de mi pago"));
  assertEquals(launcher.clasificaciones.length, 1, "el respaldo es el modelo");
  assertEquals(r.rama, null);
});
