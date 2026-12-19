/** Cola: serie por conversación, tope global, agrupación por último mensaje y errores aislados. */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { createQueue } from "../../src/core/queue.ts";

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.test("cola: misma conversación en serie y en orden; distintas en paralelo hasta el tope", async () => {
  const queue = createQueue(2);
  const order: string[] = [];
  let simultaneos = 0;
  let maximo = 0;
  const work = (c: string, id: string) =>
    queue.encolar({
      iconversacion: c,
      idMensaje: id,
      ejecutar: async () => {
        simultaneos++;
        maximo = Math.max(maximo, simultaneos);
        await espera(20);
        order.push(`${c}:${id}`);
        simultaneos--;
      },
    });
  await Promise.all([work("a", "1"), work("a", "2"), work("b", "1"), work("c", "1")]);
  await espera(0);
  assert(order.indexOf("a:1") < order.indexOf("a:2"));
  assertEquals(maximo, 2);
  assertEquals(queue.estado(), { pendientes: 0, activos: 0, conversaciones: 0 });
});

Deno.test("cola: solo el último mensaje de la conversación sigue vigente", async () => {
  const queue = createQueue(1);
  const a = queue.encolar({ iconversacion: "a", idMensaje: "1", ejecutar: async () => {} });
  const b = queue.encolar({ iconversacion: "a", idMensaje: "2", ejecutar: async () => {} });
  assertEquals([queue.vigente("a", "1"), queue.vigente("a", "2")], [false, true]);
  await Promise.all([a, b]);
});

Deno.test("cola: un trabajo que lanza no frena al siguiente", async () => {
  const queue = createQueue(1);
  let corrio = false;
  await queue.encolar({ iconversacion: "a", idMensaje: "1", ejecutar: () => Promise.reject(new Error("boom")) });
  await queue.encolar({ iconversacion: "a", idMensaje: "2", ejecutar: () => { corrio = true; return Promise.resolve(); } });
  assert(corrio);
});
