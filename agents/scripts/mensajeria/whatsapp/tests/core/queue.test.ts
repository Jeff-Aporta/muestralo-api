/** Cola: serie por conversación, tope global, agrupación por último mensaje y errores aislados. */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { crearCola } from "../../src/core/queue.ts";

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.test("cola: misma conversación en serie y en orden; distintas en paralelo hasta el tope", async () => {
  const cola = crearCola(2);
  const orden: string[] = [];
  let simultaneos = 0;
  let maximo = 0;
  const trabajo = (c: string, id: string) =>
    cola.encolar({
      iconversacion: c,
      idMensaje: id,
      ejecutar: async () => {
        simultaneos++;
        maximo = Math.max(maximo, simultaneos);
        await espera(20);
        orden.push(`${c}:${id}`);
        simultaneos--;
      },
    });
  await Promise.all([trabajo("a", "1"), trabajo("a", "2"), trabajo("b", "1"), trabajo("c", "1")]);
  await espera(0);
  assert(orden.indexOf("a:1") < orden.indexOf("a:2"));
  assertEquals(maximo, 2);
  assertEquals(cola.estado(), { pendientes: 0, activos: 0, conversaciones: 0 });
});

Deno.test("cola: solo el último mensaje de la conversación sigue vigente", async () => {
  const cola = crearCola(1);
  const a = cola.encolar({ iconversacion: "a", idMensaje: "1", ejecutar: async () => {} });
  const b = cola.encolar({ iconversacion: "a", idMensaje: "2", ejecutar: async () => {} });
  assertEquals([cola.vigente("a", "1"), cola.vigente("a", "2")], [false, true]);
  await Promise.all([a, b]);
});

Deno.test("cola: un trabajo que lanza no frena al siguiente", async () => {
  const cola = crearCola(1);
  let corrio = false;
  await cola.encolar({ iconversacion: "a", idMensaje: "1", ejecutar: () => Promise.reject(new Error("boom")) });
  await cola.encolar({ iconversacion: "a", idMensaje: "2", ejecutar: () => { corrio = true; return Promise.resolve(); } });
  assert(corrio);
});
