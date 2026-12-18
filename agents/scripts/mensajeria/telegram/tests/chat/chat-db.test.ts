/**
 * PRUEBAS DE LA BASE DEL CHAT (lo mínimo: que la base se crea, que un mensaje se publica y se lee, y
 * que el hilo se identifica por `chat:tema`).
 *
 * SIN RED: la base es temporal (en `/tmp`) y se borra al terminar. El grafo de DER está en la caché de
 * Deno, así que las pruebas no descargan nada.
 */
import { assert, assertEquals } from "@std/assert";
import { ChatDatabase, hiloChatId, hiloThreadId } from "../../src/chat/chat-db.ts";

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
    const entrada = await bd.guardarEntradaConCursor({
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

    assert(entrada.insertado, "el mensaje tiene que quedar insertado");
    assertEquals(entrada.fila.direccion, "in");

    const historial = await bd.historialHilo(10, false, "12345:0");
    assertEquals(historial.length, 1);
    assertEquals(historial[0].texto, "hola, bot");
    assertEquals(historial[0].dir, "in");
    assertEquals(historial[0].clave, "12345:0");

    // El cursor y el mensaje se escriben en la MISMA operación.
    assertEquals(await bd.cursor(), 42);
  });
});

Deno.test("el mismo mensaje no se duplica", async () => {
  await conBaseTemporal(async (bd) => {
    const mensaje = {
      cursor: 5,
      updateId: 9,
      chatId: 12345,
      threadId: 0,
      clave: "12345:0",
      usuarioId: 8707019767,
      msgId: 101,
      texto: "hola otra vez",
    };
    await bd.guardarEntradaConCursor(mensaje);
    const segundo = await bd.guardarEntradaConCursor(mensaje);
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
    const tema = await bd.historialHilo(10, false, "-100999:5");

    assertEquals(privado.length, 1);
    assertEquals(privado[0].clave, "12345:0");
    assertEquals(privado[0].chat_id, "12345");
    assertEquals(privado[0].thread_id, 0);

    assertEquals(tema.length, 1);
    assertEquals(tema[0].clave, "-100999:5");
    assertEquals(tema[0].thread_id, 5);

    // Los dos hilos están separados: lo que se dice en uno no aparece en el otro.
    assertEquals((await bd.historialHilo(10, false, "12345:0"))[0].texto, "en privado");
  });
});

Deno.test("la clave del hilo se parte en chat y tema", () => {
  assertEquals(hiloChatId("12345:0"), "12345");
  assertEquals(hiloThreadId("12345:0"), 0);
  assertEquals(hiloChatId("-100999:5"), "-100999");
  assertEquals(hiloThreadId("-100999:5"), 5);
});
