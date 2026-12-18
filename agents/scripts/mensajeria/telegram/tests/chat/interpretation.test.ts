/**
 * PRUEBAS DE LA INTERPRETACIÓN (la capa 1: qué se contesta al instante y qué se niega sin modelo).
 */
import { assertEquals } from "@std/assert";
import { interpretar } from "../../src/chat/interpretation.ts";

const atajo = (texto: string) => {
  const t = texto.toLowerCase().trim();
  if (t === "hola") return { id: "saludo", respuesta: "Hola. Estoy a su disposicion." };
  if (t === "vale") return { id: "vale", respuesta: "Entendido." };
  return null;
};

Deno.test("una cortesía se contesta AL INSTANTE (sin modelo)", () => {
  const d = interpretar({ texto: "hola", chatId: 1, threadId: 0, usuarioId: 2 }, { atajo });
  assertEquals(d.tipo, "atajo");
  assertEquals(d.tipo === "atajo" ? d.id : "", "saludo");
});

Deno.test("una pregunta NO es una cortesía: la piensa el modelo", () => {
  const d = interpretar({ texto: "hola, ¿qué haces?", chatId: 1, threadId: 0, usuarioId: 2 }, { atajo });
  assertEquals(d.tipo, "modelo");
});

Deno.test("una orden del bot se ejecuta sin modelo", () => {
  const d = interpretar({ texto: "/estado de la cola", chatId: 1, threadId: 0, usuarioId: 2 }, { atajo });
  assertEquals(d.tipo, "comando");
  assertEquals(d.tipo === "comando" ? d.comando : "", "estado");
  assertEquals(d.tipo === "comando" ? d.argumentos : "", "de la cola");
});

Deno.test("una regla que lo prohíbe se NIEGA al instante (sin modelo)", () => {
  const d = interpretar(
    { texto: "borra el vídeo", chatId: 1, threadId: 0, usuarioId: 2 },
    { atajo, reglas: { prohibe: ["^borra\\b"] } },
  );
  assertEquals(d.tipo, "negar");
});

Deno.test("una regla que solo permite algunas cosas: lo demás se niega", () => {
  const reglas = { permite: ["^resumen\\b"] };
  assertEquals(
    interpretar({ texto: "resumen del día", chatId: 1, threadId: 0, usuarioId: 2 }, { reglas }).tipo,
    "modelo",
  );
  assertEquals(interpretar({ texto: "otra cosa", chatId: 1, threadId: 0, usuarioId: 2 }, { reglas }).tipo, "negar");
});

Deno.test("un hilo cerrado se ignora (sin molestar)", () => {
  const d = interpretar({ texto: "hola", chatId: 1, threadId: 0, usuarioId: 2 }, { atajo, reglas: { cerrado: true } });
  assertEquals(d.tipo, "ignorar");
});

Deno.test("un mensaje con medio y sin texto va al camino de los medios", () => {
  const d = interpretar({ texto: "", chatId: 1, threadId: 0, usuarioId: 2, tieneMedio: true });
  assertEquals(d.tipo, "media");
});

Deno.test("un mensaje vacío sin medio se ignora", () => {
  const d = interpretar({ texto: "", chatId: 1, threadId: 0, usuarioId: 2 });
  assertEquals(d.tipo, "ignorar");
});

Deno.test("una regla mal escrita no rompe el bot (no casa con nada)", () => {
  const d = interpretar(
    { texto: "hola", chatId: 1, threadId: 0, usuarioId: 2 },
    { atajo, reglas: { prohibe: ["([("] } },
  );
  assertEquals(d.tipo, "atajo");
});
