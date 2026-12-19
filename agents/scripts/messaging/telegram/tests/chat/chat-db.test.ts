/**
 * PRUEBAS DE LA BASE DEL CHAT (lo mínimo: que la base se crea, que un mensaje se publica y se lee, y
 * que el hilo se identifica por `chat:tema`).
 *
 * SIN RED: la base es temporal (en `/tmp`) y se borra al terminar. El grafo de DER está en la caché de
 * Deno, así que las pruebas no descargan nada.
 */
import { assert, assertEquals } from "@std/assert";
import { ChatDatabase, threadChatId, threadThreadId } from "../../src/chat/chat-db.ts";

/** Abre una base temporal, la usa y la borra (con su carpeta). */
async function conBaseTemporal(fn: (bd: ChatDatabase) => Promise<void>): Promise<void> {
  const dir = await Deno.makeTempDir({ prefix: "muestralo-tg-bd-" });
  try {
    const bd = new ChatDatabase(`${dir}/chat.sqlite`);
    await bd.init();
    try {
      await fn(bd);
    } finally {
      await bd.close();
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

Deno.test("la base se crea, se publica un mensaje y se lee", async () => {
  await conBaseTemporal(async (bd) => {
    const input = await bd.guardarEntradaConCursor({
      cursor: 42,
      updateId: 7,
      chatId: 12345,
      threadId: 0,
      clave: "12345:0",
      usuarioId: 8707019767,
      usuarioNombre: "Jeff",
      msgId: 99,
      texto: "hola, bot",
    });

    assert(input.insertado, "el mensaje tiene que quedar insertado");
    assertEquals(input.fila.direccion, "in");

    const history = await bd.historialHilo(10, false, "12345:0");
    assertEquals(history.length, 1);
    assertEquals(history[0].texto, "hola, bot");
    assertEquals(history[0].dir, "in");
    assertEquals(history[0].clave, "12345:0");

    // El cursor y el mensaje se escriben en la MISMA operación.
    assertEquals(await bd.cursor(), 42);
  });
});

Deno.test("el mismo mensaje no se duplica", async () => {
  await conBaseTemporal(async (bd) => {
    const message = {
      cursor: 5,
      updateId: 9,
      chatId: 12345,
      threadId: 0,
      clave: "12345:0",
      usuarioId: 8707019767,
      msgId: 101,
      texto: "hola otra vez",
    };
    await bd.guardarEntradaConCursor(message);
    const segundo = await bd.guardarEntradaConCursor(message);
    assertEquals(segundo.insertado, false);
    assertEquals((await bd.historialHilo(10, false, "12345:0")).length, 1);
  });
});

Deno.test("el hilo se identifica por chat:tema (en privado, el hilo es 0)", async () => {
  await conBaseTemporal(async (bd) => {
    await bd.guardarMensajeSuelto({
      chatId: 12345,
      threadId: 0,
      clave: "12345:0",
      texto: "en privado",
    });
    await bd.guardarMensajeSuelto({
      chatId: -100999,
      threadId: 5,
      clave: "-100999:5",
      texto: "en un tema",
    });

    const privado = await bd.historialHilo(10, false, "12345:0");
    const topic = await bd.historialHilo(10, false, "-100999:5");

    assertEquals(privado.length, 1);
    assertEquals(privado[0].clave, "12345:0");
    assertEquals(privado[0].chat_id, "12345");
    assertEquals(privado[0].thread_id, 0);

    assertEquals(topic.length, 1);
    assertEquals(topic[0].clave, "-100999:5");
    assertEquals(topic[0].thread_id, 5);

    // Los dos hilos están separados: lo que se dice en uno no aparece en el otro.
    assertEquals((await bd.historialHilo(10, false, "12345:0"))[0].texto, "en privado");
  });
});

Deno.test("la clave del hilo se parte en chat y tema", () => {
  assertEquals(threadChatId("12345:0"), "12345");
  assertEquals(threadThreadId("12345:0"), 0);
  assertEquals(threadChatId("-100999:5"), "-100999");
  assertEquals(threadThreadId("-100999:5"), 5);
});
