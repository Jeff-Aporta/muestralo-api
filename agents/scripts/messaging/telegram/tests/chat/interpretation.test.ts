/**
 * PRUEBAS DE LA INTERPRETACIÓN (la capa 1: qué se contesta al instante y qué se niega sin modelo).
 */
import { assertEquals } from "@std/assert";
import { interpret } from "../../src/chat/interpretation.ts";

const shortcut = (text: string) => {
  const t = text.toLowerCase().trim();
  if (t === "hola") return { id: "saludo", response: "Hola. Estoy a su disposicion." };
  if (t === "vale") return { id: "vale", response: "Entendido." };
  return null;
};

Deno.test("una cortesía se contesta AL INSTANTE (sin modelo)", () => {
  const d = interpret({ texto: "hola", chatId: 1, threadId: 0, usuarioId: 2 }, { atajo: shortcut });
  assertEquals(d.tipo, "atajo");
  assertEquals(d.tipo === "atajo" ? d.id : "", "saludo");
});

Deno.test("una pregunta NO es una cortesía: la piensa el modelo", () => {
  const d = interpret({ texto: "hola, ¿qué haces?", chatId: 1, threadId: 0, usuarioId: 2 }, { atajo: shortcut });
  assertEquals(d.tipo, "modelo");
});

Deno.test("una orden del bot se ejecuta sin modelo", () => {
  const d = interpret({ texto: "/estado de la cola", chatId: 1, threadId: 0, usuarioId: 2 }, { atajo: shortcut });
  assertEquals(d.tipo, "comando");
  assertEquals(d.tipo === "comando" ? d.comando : "", "estado");
  assertEquals(d.tipo === "comando" ? d.argumentos : "", "de la cola");
});

Deno.test("una regla que lo prohíbe se NIEGA al instante (sin modelo)", () => {
  const d = interpret(
    { texto: "borra el vídeo", chatId: 1, threadId: 0, usuarioId: 2 },
    { atajo: shortcut, reglas: { prohibe: ["^borra\\b"] } },
  );
  assertEquals(d.tipo, "negar");
});

Deno.test("una regla que solo permite algunas cosas: lo demás se niega", () => {
  const rules = { permite: ["^resumen\\b"] };
  assertEquals(
    interpret({ texto: "resumen del día", chatId: 1, threadId: 0, usuarioId: 2 }, { reglas: rules }).tipo,
    "modelo",
  );
  assertEquals(interpret({ texto: "otra cosa", chatId: 1, threadId: 0, usuarioId: 2 }, { reglas: rules }).tipo, "negar");
});

Deno.test("un hilo cerrado se ignora (sin molestar)", () => {
  const d = interpret({ texto: "hola", chatId: 1, threadId: 0, usuarioId: 2 }, { atajo: shortcut, reglas: { cerrado: true } });
  assertEquals(d.tipo, "ignorar");
});

Deno.test("un mensaje con medio y sin texto va al camino de los medios", () => {
  const d = interpret({ texto: "", chatId: 1, threadId: 0, usuarioId: 2, tieneMedio: true });
  assertEquals(d.tipo, "media");
});

Deno.test("un mensaje vacío sin medio se ignora", () => {
  const d = interpret({ texto: "", chatId: 1, threadId: 0, usuarioId: 2 });
  assertEquals(d.tipo, "ignorar");
});

Deno.test("una regla mal escrita no rompe el bot (no casa con nada)", () => {
  const d = interpret(
    { texto: "hola", chatId: 1, threadId: 0, usuarioId: 2 },
    { atajo: shortcut, reglas: { prohibe: ["([("] } },
  );
  assertEquals(d.tipo, "atajo");
});
