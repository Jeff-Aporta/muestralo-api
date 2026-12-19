/**
 * LA RAÍZ DE CADA APP: la tabla app → carpeta, la marca de cotización y las reglas del prompt con raíz.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import {
  bloqueTurn,
  contradiceAccount,
  createStorageCotizaciones,
  accountCoincide,
  extraerCotizacion,
  parsearQuantities,
  promptQuantities,
  raizOf,
  validateQuantities,
} from "../../src/agent/roots.ts";
import { assemblePrompt, RULE_TOOLS_RAIZ } from "../../src/agent/dsh-bot.ts";

Deno.test("raices: la tabla dice la raíz de cada app y solo vale si tiene AGENTS.md", async () => {
  const dir = await Deno.makeTempDir();
  const raiz = join(dir, "root");
  await Deno.mkdir(raiz);
  const table = join(dir, "raices.json");
  await Deno.writeTextFile(table, JSON.stringify({ demo: raiz, otra: join(dir, "no-existe") }));
  assertEquals(raizOf("demo", table), null, "sin AGENTS.md no es raíz");
  await Deno.writeTextFile(join(raiz, "AGENTS.md"), "# guía");
  assertEquals(raizOf("demo", table), raiz);
  assertEquals(raizOf("otra", table), null);
  assertEquals(raizOf("sin-tabla", table), null);
  assertEquals(raizOf(null, table), null);
});

Deno.test("raices: la marca de cotización se quita del mensaje y se guarda la última", () => {
  const r = extraerCotizacion("2 Burger: $61.800\nTotal: $61.800\n[[cotizacion: 2 #100000628]]\n\n\n[[cotización: 2 #100000628; 1 #122100001]]");
  assertEquals(r.lista, "2 #100000628; 1 #122100001");
  assert(!r.texto.includes("[["), "el cliente no ve la marca");
  assertEquals(extraerCotizacion("hola").lista, null);
  // Lo que no son códigos no entra (el modelo no puede colar un monto).
  assertEquals(extraerCotizacion("[[cotizacion: 2 hamburguesas; total 5000]]").lista, null);
});

Deno.test("raices: la cotización vigente queda por conversación", async () => {
  const dir = await Deno.makeTempDir();
  const storage = createStorageCotizaciones(join(dir, "c.json"));
  storage.guardar("conv-1", "2 #a", [{ pedido: "coca" }]);
  storage.guardar("conv-2", "1 #b");
  assertEquals(storage.leer("conv-1")?.lista, "2 #a");
  assertEquals(storage.leer("conv-1")?.dudosas?.length, 1);
  assertEquals(storage.leer("conv-2")?.lista, "1 #b");
  assertEquals(storage.leer("conv-3"), null);
});

Deno.test("raices: con raíz el prompt permite SOLO las herramientas de la raíz; sin raíz, ninguna", () => {
  const turns = [{ role: "user" as const, content: "hola" }];
  const prompt = assemblePrompt("contrato", turns, false, { raiz: true });
  const without = assemblePrompt("contrato", turns, false);
  assert(prompt.includes(RULE_TOOLS_RAIZ));
  assert(!prompt.includes("No ejecutes herramientas, comandos"));
  assert(without.includes("No ejecutes herramientas, comandos"));
  assert(!without.includes(RULE_TOOLS_RAIZ));
});

/** La cuenta verificada de una burger doble carne (1 unidad, $30.900). */
const ACCOUNT = {
  lineas: [{ cantidad: 1, codigo: "100000628", producto: "Burger Doble Carne", precio_unitario: 30900, subtotal: 30900 }],
  no_existen: [],
  dudosas: [],
  total: 30900,
  total_texto: "$30.900",
  completo: true,
};

Deno.test("raices: el texto que dobla la cantidad del producto se detecta como cuenta inventada", () => {
  // El caso de la ronda 1 de ensayos: el modelo leyó «doble» como una cantidad y escribió «2 x … $61.800».
  const inventado = "2 x Burger Doble Carne: $30.900 c/u = $61.800\nTotal: $61.800";
  assert(contradiceAccount(inventado, ACCOUNT), "el monto inventado tiene que verse");
  // La respuesta buena (una unidad) no se toca, ni en español ni en otro idioma.
  assert(!contradiceAccount("La Burger Doble Carne cuesta $30.900.", ACCOUNT));
  assert(!contradiceAccount("A double meat burger is $30,900.", ACCOUNT));
  assert(!contradiceAccount("2 x Burger Doble Carne: $30.900 c/u = $61.800\nTotal: $61.800", {
    ...ACCOUNT,
    lineas: [{ ...ACCOUNT.lineas[0], cantidad: 2, subtotal: 61800 }],
    total: 61800,
    total_texto: "$61.800",
  }), "si la cuenta son 2, el texto no se toca");
});

Deno.test("raices: la marca del modelo tiene que ser la misma cuenta que verificó el sistema", () => {
  assert(accountCoincide("1 #100000628", "1 #100000628"));
  assert(accountCoincide("1 #100000628; 2 #122100001", "1 #100000628; 2 #122100001"));
  assert(!accountCoincide("2 #100000628", "1 #100000628"), "el modelo dobló la cantidad");
  assert(!accountCoincide("1 #100000628", "1 #100000628; 2 #122100001"), "el modelo se inventó una línea");
  assert(accountCoincide(null, "1 #100000628"), "sin marca no hay nada que comparar");
});

Deno.test("raices: el bloque verificado lleva la marca para copiarla y avisa de «doble»/«triple»", () => {
  const bloque = bloqueTurn({
    accion: "nueva",
    cotizacion: { ...ACCOUNT, marca: "[[cotizacion: 1 #100000628]]" },
    estado: { lista: "1 #100000628", dudosas: [] },
  });
  assert(bloque.includes("1 x Burger Doble Carne: $30.900 c/u = $30.900"));
  assert(bloque.includes("TOTAL: $30.900"));
  assert(bloque.includes("[[cotizacion: 1 #100000628]]"), "la marca va a copiar");
  assert(bloque.includes("«doble»"), "se avisa de que «doble» es parte del nombre");
});

Deno.test("raices: el lector de cantidades lee el número que escribió el cliente (en su idioma)", () => {
  // El modelo puede responder con el JSON dentro de un bloque de código o con texto alrededor.
  assertEquals(parsearQuantities('[{"texto": "two", "cantidad": 2}]'), [{ texto: "two", cantidad: 2 }]);
  assertEquals(parsearQuantities('```json\n[{"texto": "deux pizzas", "cantidad": 2}]\n```'), [{ texto: "deux pizzas", cantidad: 2 }]);
  assertEquals(parsearQuantities('aquí van: [{"texto": "zwei", "cantidad": 2}] listo'), [{ texto: "zwei", cantidad: 2 }]);
  // Lo que no se puede leer es NADA: nunca se inventa una cantidad.
  assertEquals(parsearQuantities("no hay cantidades"), []);
  assertEquals(parsearQuantities("[]"), []);
  assertEquals(parsearQuantities('[{"texto": "two", "cantidad": "dos"}]'), []);
  assertEquals(parsearQuantities('[{"texto": "two", "cantidad": 0}]'), []);
  assertEquals(parsearQuantities('[roto'), []);
});

Deno.test("raices: una cantidad solo vale si su texto está ESCRITO en el mensaje del cliente", () => {
  const message = "two burgers please";
  assertEquals(validateQuantities([{ texto: "two", cantidad: 2 }], message), [{ texto: "two", cantidad: 2 }]);
  // El modelo tradujo «deux» a «dos»: ese texto no está en el mensaje → se descarta (la cuenta sigue de 1).
  assertEquals(validateQuantities([{ texto: "dos", cantidad: 2 }], "deux pizzas"), []);
  // Cantidades imposibles: 0, negativo, texto o un número enorme.
  assertEquals(validateQuantities([{ texto: "two", cantidad: 0 }], message), []);
  assertEquals(validateQuantities([{ texto: "two", cantidad: -2 }], message), []);
  assertEquals(validateQuantities([{ texto: "two", cantidad: "dos" }], message), []);
  assertEquals(validateQuantities([{ texto: "two", cantidad: 1000 }], message), []);
  assertEquals(validateQuantities("nada", message), []);
});

Deno.test("raices: el prompt del lector lleva el mensaje y los nombres del menú (sin listas por idioma)", () => {
  const p = promptQuantities("two burgers please", [{ texto: "two burgers please", producto: "Burger Doble Carne" }]);
  assert(p.includes("two burgers please"), "el mensaje del cliente va entero");
  assert(p.includes("«Burger Doble Carne»"), "el nombre del producto va, para que «doble» no cuente");
  assert(p.includes("NO cuenta"), "se avisa de que el nombre no es una cantidad");
  assert(!/\btwo\b.*\bdeux\b.*\bzwei\b/s.test(p), "no hay una lista de palabras de número por idioma");
});
