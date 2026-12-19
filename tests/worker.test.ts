/**
 * worker.test.ts — EL WORKER (el que no se cae).
 *
 * Pruebas sin red y sin base de datos: solo el reloj y el supervisor de tareas.
 */

import { assert, assertEquals } from "@std/assert";
import { Supervisor } from "../src/service.ts";

/** Un reloj controlable. */
function reloj(inicial: number): { ahora: () => number; avanzar(ms: number): void } {
  let t = inicial;
  return {
    ahora: () => t,
    avanzar: (ms: number) => {
      t += ms;
    },
  };
}

Deno.test("una tarea que falla no tumba el worker", async () => {
  const supervisor = new Supervisor({
    tareas: [{
      nombre: "rota",
      cron: "*/5 * * * *",
      handler: () => {
        throw new Error("esta tarea está rota");
      },
    }],
  });
  const output = await supervisor.ejecutar("rota");
  assertEquals(output, undefined);
  const state = supervisor.estado();
  assertEquals(state.length, 1);
  assertEquals(state[0]?.fallos, 1);
  assertEquals(state[0]?.ultimoOk, false);
  assertEquals(state[0]?.ultimoError, "esta tarea está rota");
});

Deno.test("una tarea que va bien se anota", async () => {
  const supervisor = new Supervisor({
    tareas: [{ nombre: "buena", cron: "*/5 * * * *", handler: () => "hecho" }],
  });
  assertEquals(await supervisor.ejecutar("buena"), "hecho");
  const state = supervisor.estado()[0];
  assertEquals(state?.ejecuciones, 1);
  assertEquals(state?.fallos, 0);
  assertEquals(state?.ultimoOk, true);
  assertEquals(state?.ultimoError, null);
});

Deno.test("el cron dispara la tarea una vez por minuto", async () => {
  const r = reloj(Date.parse("2026-01-01T10:00:00Z"));
  let veces = 0;
  const supervisor = new Supervisor({
    ahora: r.ahora,
    tareas: [{
      nombre: "cada-minuto",
      cron: "*/1 * * * *",
      handler: () => {
        veces++;
      },
    }],
  });
  await supervisor.revisar();
  assertEquals(veces, 1);
  // el mismo minuto: no se repite
  await supervisor.revisar();
  assertEquals(veces, 1);
  // el minuto siguiente: sí
  r.avanzar(60_000);
  await supervisor.revisar();
  assertEquals(veces, 2);
});

Deno.test("una tarea que no toca su cron no corre", async () => {
  const r = reloj(Date.parse("2026-01-01T10:00:00Z"));
  let veces = 0;
  const supervisor = new Supervisor({
    ahora: r.ahora,
    tareas: [{
      nombre: "a-las-tres",
      cron: "0 3 * * *",
      handler: () => {
        veces++;
      },
    }],
  });
  await supervisor.revisar();
  assertEquals(veces, 0);
});

Deno.test("una tarea lenta no se solapa consigo misma", async () => {
  let soltar!: () => void;
  const espera = new Promise<void>((res) => {
    soltar = res;
  });
  const supervisor = new Supervisor({
    tareas: [{ nombre: "lenta", cron: "*/1 * * * *", handler: () => espera }],
  });
  const primera = supervisor.ejecutar("lenta");
  const segunda = await supervisor.ejecutar("lenta");
  assertEquals(segunda, undefined);
  soltar();
  await primera;
  assertEquals(supervisor.estado()[0]?.ejecuciones, 1);
});

Deno.test("el reloj roto avisa: el fallo no se pierde en silencio", async () => {
  const failures: unknown[] = [];
  const supervisor = new Supervisor({
    ahora: () => {
      throw new Error("el reloj falló");
    },
    intervaloMs: 10,
    alFallar: (e) => failures.push(e),
    tareas: [{ nombre: "t", cron: "* * * * *", handler: () => undefined }],
  });
  supervisor.iniciar();
  try {
    const limite = Date.now() + 3000;
    while (failures.length === 0 && Date.now() < limite) {
      await new Promise((r) => setTimeout(r, 10));
    }
  } finally {
    supervisor.detener();
  }
  // sin esta señal, el fallo del reloj se perdería en silencio (y las tareas dejarían de correr)
  assert(failures.length >= 1, "el reloj roto no avisó de su fallo");
  assert(failures[0] instanceof Error && failures[0].message === "el reloj falló");
});

Deno.test("el supervisor avisa de las tareas repetidas y de los crones inválidos", () => {
  assert(
    (() => {
      try {
        new Supervisor({
          tareas: [{ nombre: "a", cron: "* * * * *", handler: () => undefined }, {
            nombre: "a",
            cron: "* * * * *",
            handler: () => undefined,
          }],
        });
        return false;
      } catch {
        return true;
      }
    })(),
  );
  assert(
    (() => {
      try {
        new Supervisor({ tareas: [{ nombre: "a", cron: "no es cron", handler: () => undefined }] });
        return false;
      } catch {
        return true;
      }
    })(),
  );
});
