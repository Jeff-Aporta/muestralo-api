/**
 * PRUEBAS DEL LATIDO (el bot dice que está vivo).
 *
 * CERO cuota y SIN red: solo el motor con un cliente falso. Lo que se comprueba es el QUÉ:
 *   1. el latido se escribe en la carpeta de estado con la hora y el pid del proceso (el pid dice
 *      QUIÉN está vivo: el watchdog solo se fía del latido del proceso que está corriendo);
 *   2. el motor lo renueva en CADA vuelta del bucle de recepción: si dejara de renovarse, quien
 *      vigila creería que el bot está sordo y lo reiniciaría sin motivo (pasó el 3-dic-2026);
 *   3. un latido que falla (no se puede escribir) NO tumba al bot.
 */
import { assert, assertEquals } from "@std/assert";
import { createMotor } from "../../src/agent/bot.ts";
import { writeHeartbeat, readHeartbeat, HEARTBEAT_FILE } from "../../src/core/heartbeat.ts";
import type { ClienteTelegram } from "../../src/channel/telegram-api.ts";

// La carpeta de estado es temporal: las pruebas no tocan el estado de verdad.
const folder = await Deno.makeTempDir({ prefix: "latido-test-" });
globalThis.addEventListener("unload", () => {
  try {
    Deno.removeSync(folder, { recursive: true });
  } catch {
    // nada
  }
});

/** Un cliente de Telegram falso: siempre sin updates (el bucle solo hace vueltas). */
function clientFalse(): { cliente: ClienteTelegram; vueltas: () => number } {
  let n = 0;
  const client = {
    base: "https://api.telegram.org",
    listo: true,
    getMe: () => Promise.resolve({}),
    getUpdates: () => {
      n++;
      return Promise.resolve([]);
    },
    sendMessage: () => Promise.resolve({}),
  } as unknown as ClienteTelegram;
  return { cliente: client, vueltas: () => n };
}

Deno.test("el latido se escribe en la carpeta de estado con la hora y el pid", () => {
  const route = writeHeartbeat(folder, 4242);
  assert(route.endsWith(HEARTBEAT_FILE));
  const latido = readHeartbeat(folder);
  assert(latido !== null);
  assertEquals(latido.pid, 4242);
  assert(Number.isFinite(Date.parse(latido.ts)));
});

Deno.test("el motor renueva el latido en cada vuelta del bucle de recepción", async () => {
  const { cliente: client, vueltas } = clientFalse();
  let latidos = 0;
  const motor = createMotor({ cliente: client, heartbeat: () => { latidos++; } });
  await motor.arrancar({ parar: () => vueltas() >= 3, esperar: 1 });
  assert(vueltas() >= 3);
  assertEquals(latidos, vueltas());
});

Deno.test("un latido que falla NO tumba al bot", async () => {
  const { cliente: client, vueltas } = clientFalse();
  const motor = createMotor({
    cliente: client,
    heartbeat: () => {
      throw new Error("no se pudo escribir el latido");
    },
  });
  await motor.arrancar({ parar: () => vueltas() >= 2, esperar: 1 });
  assert(vueltas() >= 2);
});
