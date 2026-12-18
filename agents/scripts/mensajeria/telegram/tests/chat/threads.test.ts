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
  abrirGrupo,
  asignarTema,
  autorizado,
  avisoUnico,
  claveHilo,
  dirEstado,
  esCliente,
  grupoAbierto,
  grupoActivo,
  hiloDe,
  marcarCliente,
  nombreTema,
  quitarCliente,
  quitarTema,
  registrarGrupo,
  registrarTema,
  ultimoGrupo,
  VAR_ESTADO,
} from "../../src/chat/threads.ts";

// La carpeta de estado de las pruebas: una temporal,isolada de la de verdad.
const carpeta = await Deno.makeTempDir({ prefix: "hilos-test-" });
Deno.env.set(VAR_ESTADO, carpeta);

/** Escribe la lista de permitidos de la prueba. */
async function escribirPermitidos(datos: Record<string, unknown>): Promise<void> {
  await Deno.writeTextFile(`${carpeta}/permitidos.json`, JSON.stringify(datos));
}

Deno.test("la clave de un hilo es chat_id:message_thread_id", () => {
  assertEquals(claveHilo(123, 5), "123:5");
  assertEquals(claveHilo(123), "123:0");
  assertEquals(claveHilo(123, null), "123:0");
  assertEquals(claveHilo(123, 0), "123:0");
  assertEquals(claveHilo("-1001234567890", 7), "-1001234567890:7");
});

Deno.test("en el chat privado solo hay un hilo (el 0)", () => {
  const hilo = hiloDe({ chat: { id: 42, type: "private" }, message_thread_id: 9 });
  assertEquals(hilo.thread, 0);
  assertEquals(hilo.clave, "42:0");
  assertEquals(hilo.esGrupo, false);
  assertEquals(hilo.esForo, false);
});

Deno.test("en un grupo, el tema General (hilo 1) es el hilo 0", () => {
  const general = hiloDe({ chat: { id: -100, type: "supergroup" }, message_thread_id: 1 });
  assertEquals(general.thread, 0);
  assertEquals(general.esGrupo, true);
  assertEquals(general.esForo, true);
});

Deno.test("en un foro, cada tema tiene su hilo", () => {
  const tema = hiloDe({ chat: { id: -100, type: "supergroup", is_forum: true }, message_thread_id: 7 });
  assertEquals(tema.thread, 7);
  assertEquals(tema.clave, "-100:7");
  assertEquals(tema.esForo, true);
});

Deno.test("el nombre de un tema se guarda y se recupera", () => {
  registrarTema(-100, 7, "  Ideas  ");
  assertEquals(nombreTema(-100, 7), "Ideas");
  // un tema que aun no se conoce
  assertEquals(nombreTema(-100, 9), "tema 9");
  // el hilo 0 es el tema general
  assertEquals(nombreTema(-100, 0), "tema general");
});

Deno.test("un grupo se activa cuando el autor habla en el", () => {
  assertEquals(grupoActivo(-500), false);
  registrarGrupo(-500, "Grupo de prueba");
  assertEquals(grupoActivo(-500), true);
  assertEquals(ultimoGrupo(), -500);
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
  await escribirPermitidos({ usuarios: [99], owner: 7 });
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
  await escribirPermitidos({ usuarios: [], owner: 7 });
  asignarTema(-800, 5, 555);
  assertEquals(
    autorizado({ chat: -800, thread: 5, usuarioId: 555, ownerId: 7, esGrupo: true }),
    true,
  );
  assertEquals(
    autorizado({ chat: -800, thread: 6, usuarioId: 555, ownerId: 7, esGrupo: true }),
    false,
  );
  quitarTema(-800, 5, 555);
  assertEquals(
    autorizado({ chat: -800, thread: 5, usuarioId: 555, ownerId: 7, esGrupo: true }),
    false,
  );
});

Deno.test("un grupo abierto deja hablar a todo el mundo", async () => {
  await escribirPermitidos({ usuarios: [], owner: 7 });
  assertEquals(grupoAbierto(-900), false);
  abrirGrupo(-900, true);
  assertEquals(grupoAbierto(-900), true);
  assertEquals(
    autorizado({ chat: -900, thread: 8, usuarioId: 4321, ownerId: 7, esGrupo: true }),
    true,
  );
});

Deno.test("el modo cliente se marca y se quita", () => {
  assertEquals(esCliente(-1000), false);
  const ficha = marcarCliente(-1000, { autor: 7, nombre: "Cliente de prueba" });
  assertExists(ficha);
  assertEquals(esCliente(-1000), true);
  assertEquals(quitarCliente(-1000)?.chat, -1000);
  assertEquals(esCliente(-1000), false);
});

Deno.test("el aviso a un usuario no autorizado se hace una sola vez", () => {
  assertEquals(avisoUnico("-1100:0", 321), true);
  assertEquals(avisoUnico("-1100:0", 321), false);
  assertEquals(avisoUnico("-1100:0", 322), true);
});

Deno.test("la carpeta de estado sale de la variable de entorno", () => {
  // no hay ninguna ruta fija en el codigo: la carpeta la dice el entorno
  assertEquals(Deno.env.get(VAR_ESTADO), carpeta);
  assertEquals(dirEstado(), carpeta);
});

Deno.test("se borra la carpeta de estado temporal", async () => {
  Deno.env.delete(VAR_ESTADO);
  await Deno.remove(carpeta, { recursive: true });
});
