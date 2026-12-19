/**
 * PRUEBAS DE HILOS Y TEMAS.
 *
 * Lo que se comprueba aqui:
 *   · la clave de un hilo es `chat_id:message_thread_id` y en privado el hilo es 0;
 *   · el nombre de un tema se guarda y se recupera;
 *   · el grupo se activa cuando el autor habla en el;
 *   · quien puede hablar con el bot (el autor, la lista global, la asignacion por tema, el grupo
 *     abierto);
 *   · el modo cliente.
 *
 * Las pruebas usan una carpeta de estado temporal: no tocan el estado de verdad.
 */

import { assertEquals, assertExists } from "@std/assert";
import {
  openGroup,
  asignarTopic,
  autorizado,
  uniqueNotice,
  keyThread,
  dirState,
  esCliente,
  groupOpen,
  groupActive,
  threadOf,
  markCliente,
  nameTopic,
  removeCliente,
  removeTopic,
  registrarGroup,
  registrarTopic,
  lastGroup,
  VAR_STATE,
} from "../../src/chat/threads.ts";

// La carpeta de estado de las pruebas: una temporal,isolada de la de verdad.
const carpeta = await Deno.makeTempDir({ prefix: "hilos-test-" });
Deno.env.set(VAR_STATE, carpeta);

/** Escribe la lista de permitidos de la prueba. */
async function writeAllowed(data: Record<string, unknown>): Promise<void> {
  await Deno.writeTextFile(`${carpeta}/permitidos.json`, JSON.stringify(data));
}

Deno.test("la clave de un hilo es chat_id:message_thread_id", () => {
  assertEquals(keyThread(123, 5), "123:5");
  assertEquals(keyThread(123), "123:0");
  assertEquals(keyThread(123, null), "123:0");
  assertEquals(keyThread(123, 0), "123:0");
  assertEquals(keyThread("-1001234567890", 7), "-1001234567890:7");
});

Deno.test("en el chat privado solo hay un hilo (el 0)", () => {
  const hilo = threadOf({ chat: { id: 42, type: "private" }, message_thread_id: 9 });
  assertEquals(hilo.thread, 0);
  assertEquals(hilo.clave, "42:0");
  assertEquals(hilo.esGrupo, false);
  assertEquals(hilo.esForo, false);
});

Deno.test("en un grupo, el tema General (hilo 1) es el hilo 0", () => {
  const general = threadOf({ chat: { id: -100, type: "supergroup" }, message_thread_id: 1 });
  assertEquals(general.thread, 0);
  assertEquals(general.esGrupo, true);
  assertEquals(general.esForo, true);
});

Deno.test("en un foro, cada tema tiene su hilo", () => {
  const topic = threadOf({ chat: { id: -100, type: "supergroup", is_forum: true }, message_thread_id: 7 });
  assertEquals(topic.thread, 7);
  assertEquals(topic.clave, "-100:7");
  assertEquals(topic.esForo, true);
});

Deno.test("el nombre de un tema se guarda y se recupera", () => {
  registrarTopic(-100, 7, "  Ideas  ");
  assertEquals(nameTopic(-100, 7), "Ideas");
  // un tema que aun no se conoce
  assertEquals(nameTopic(-100, 9), "tema 9");
  // el hilo 0 es el tema general
  assertEquals(nameTopic(-100, 0), "tema general");
});

Deno.test("un grupo se activa cuando el autor habla en el", () => {
  assertEquals(groupActive(-500), false);
  registrarGroup(-500, "Grupo de prueba");
  assertEquals(groupActive(-500), true);
  assertEquals(lastGroup(), -500);
});

Deno.test("el autor puede hablar siempre", () => {
  assertEquals(
    autorizado({ chat: -600, thread: 4, usuarioId: 7, ownerId: 7, esGrupo: true }),
    true,
  );
  assertEquals(
    autorizado({ chat: 7, thread: 0, usuarioId: 7, ownerId: 7, esGrupo: false }),
    true,
  );
});

Deno.test("la lista global puede en privado y en el tema general de un grupo", async () => {
  await writeAllowed({ usuarios: [99], owner: 7 });
  assertEquals(
    autorizado({ chat: 99, thread: 0, usuarioId: 99, ownerId: 7, esGrupo: false }),
    true,
  );
  assertEquals(
    autorizado({ chat: -700, thread: 0, usuarioId: 99, ownerId: 7, esGrupo: true }),
    true,
  );
  // en un grupo, la lista global NO vale en un tema con nombre
  assertEquals(
    autorizado({ chat: -700, thread: 3, usuarioId: 99, ownerId: 7, esGrupo: true }),
    false,
  );
  // quien no esta en la lista, no
  assertEquals(
    autorizado({ chat: 99, thread: 0, usuarioId: 1234, ownerId: 7, esGrupo: false }),
    false,
  );
});

Deno.test("la asignacion de un tema vale solo en ese tema", async () => {
  await writeAllowed({ usuarios: [], owner: 7 });
  asignarTopic(-800, 5, 555);
  assertEquals(
    autorizado({ chat: -800, thread: 5, usuarioId: 555, ownerId: 7, esGrupo: true }),
    true,
  );
  assertEquals(
    autorizado({ chat: -800, thread: 6, usuarioId: 555, ownerId: 7, esGrupo: true }),
    false,
  );
  removeTopic(-800, 5, 555);
  assertEquals(
    autorizado({ chat: -800, thread: 5, usuarioId: 555, ownerId: 7, esGrupo: true }),
    false,
  );
});

Deno.test("un grupo abierto deja hablar a todo el mundo", async () => {
  await writeAllowed({ usuarios: [], owner: 7 });
  assertEquals(groupOpen(-900), false);
  openGroup(-900, true);
  assertEquals(groupOpen(-900), true);
  assertEquals(
    autorizado({ chat: -900, thread: 8, usuarioId: 4321, ownerId: 7, esGrupo: true }),
    true,
  );
});

Deno.test("el modo cliente se marca y se quita", () => {
  assertEquals(esCliente(-1000), false);
  const ficha = markCliente(-1000, { autor: 7, nombre: "Cliente de prueba" });
  assertExists(ficha);
  assertEquals(esCliente(-1000), true);
  assertEquals(removeCliente(-1000)?.chat, -1000);
  assertEquals(esCliente(-1000), false);
});

Deno.test("el aviso a un usuario no autorizado se hace una sola vez", () => {
  assertEquals(uniqueNotice("-1100:0", 321), true);
  assertEquals(uniqueNotice("-1100:0", 321), false);
  assertEquals(uniqueNotice("-1100:0", 322), true);
});

Deno.test("la carpeta de estado sale de la variable de entorno", () => {
  // no hay ninguna ruta fija en el codigo: la carpeta la dice el entorno
  assertEquals(Deno.env.get(VAR_STATE), carpeta);
  assertEquals(dirState(), carpeta);
});

Deno.test("se borra la carpeta de estado temporal", async () => {
  Deno.env.delete(VAR_STATE);
  await Deno.remove(carpeta, { recursive: true });
});
