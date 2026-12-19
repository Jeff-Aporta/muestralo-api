/**
 * invoke.test.ts — LA INVOCACIÓN DEL ASISTENTE: sesión, vigencia de 48 h, perfil concatenado y autorización.
 * No lanza `dsh`: el ejecutor se inyecta.
 */
import { assert, assertEquals } from "@std/assert";
import {
  autorizadoTelegram,
  comandoOf,
  type InputInvocacion,
  invoke_tg,
  invoke_wpp,
  MESSAGE_WITHOUT_PERMISSIONS,
  profileOf,
  resolveSession,
  vigenciaSession,
} from "../agents/assistant-cli/invoke.ts";

const base: Omit<InputInvocacion, "sesion"> = {
  appNombre: "Tienda de Prueba",
  iapp: "prueba",
  appDir: "./app",
  mensaje: "Hola, ¿cómo va mi pedido?",
};
const output = (code = 0) => (): Promise<{ codigo: number; salida: string }> =>
  Promise.resolve({ codigo: code, salida: "respuesta" });

Deno.test("la sesión: un JWT válido de admin es administrador; uno inválido no sube de nivel", async () => {
  const verify = (t: string) => t === "bueno" ? { sub: "u1", rol: "admin" } : t === "cliente" ? { sub: "c9" } : null;
  assertEquals((await resolveSession({ jwt: "bueno", verificar: verify })).atencion, "administrador");
  assertEquals((await resolveSession({ jwt: "cliente", verificar: verify })).atencion, "cliente");
  assertEquals((await resolveSession({ jwt: "falso", verificar: verify })).atencion, "anonimo");
  assertEquals((await resolveSession({ jwt: "falso", verificar: verify, clienteDelNumero: "c7" })).id, "c7");
  assertEquals((await resolveSession({ verificar: verify })).atencion, "anonimo");
});

Deno.test("la sesión vive 48 horas de inactividad", () => {
  const now = new Date("2026-12-06T12:00:00Z");
  assertEquals(vigenciaSession(undefined, now), "reiniciar");
  assertEquals(vigenciaSession(new Date("2026-12-05T12:00:00Z"), now), "reanudar");
  assertEquals(vigenciaSession(new Date("2026-12-04T12:00:00Z"), now), "reanudar", "justo 48 h: aún vigente");
  assertEquals(vigenciaSession(new Date("2026-12-04T11:59:00Z"), now), "reiniciar");
});

Deno.test("el perfil concatena el común y el del canal, sin frontmatter", async () => {
  const wpp = await profileOf("wpp");
  // Lo común («asistente») y lo del canal («WhatsApp»), sin el frontmatter.
  assert(wpp.includes("asistente") && wpp.includes("WhatsApp"), "el perfil lleva lo común y lo del canal");
  assert(!wpp.startsWith("---"));
  const tg = await profileOf("tg");
  assert(tg.includes("asistente") && tg.includes("Telegram") && tg.includes("administración"));
});

Deno.test("el comando quema el modelo, ata la app y pasa el contexto de la sesión", async () => {
  const c = await comandoOf("wpp", { ...base, sesion: { atencion: "cliente", id: "c9" } }, { overlaysDir: "/ov" });
  assertEquals(c.env["DSH_MODELO"], "minimax-m3");
  assertEquals(c.env["DSH_ESFUERZO"], "low");
  assertEquals(c.env["DSH_APP"], "prueba");
  assert(c.args.includes("/ov/minimax-m3-low.patch.yml"));
  const prompt = c.args.at(-1) ?? "";
  assert(
    prompt.includes("Tienda de Prueba") && prompt.includes("--cliente c9") && prompt.includes("¿cómo va mi pedido?"),
  );
  const t = await comandoOf("tg", { ...base, sesion: { atencion: "administrador", id: "u1" } });
  assertEquals(t.env["DSH_MODELO"], "minimax-m3.1-flash");
});

Deno.test("Telegram solo responde al administrador autorizado", async () => {
  assertEquals(autorizadoTelegram("1", ["1", "2"]), true);
  assertEquals(autorizadoTelegram("3", ["1", "2"]), false);
  const ajeno = await invoke_tg(
    { ...base, sesion: { atencion: "administrador" }, telegramId: "3", administradoresTelegram: ["1"] },
    { ejecutar: output() },
  );
  assert(!ajeno.ok);
  assertEquals(ajeno.respuesta, MESSAGE_WITHOUT_PERMISSIONS);
  const admin = await invoke_tg(
    { ...base, sesion: { atencion: "administrador" }, telegramId: "1", administradoresTelegram: ["1"] },
    { ejecutar: output() },
  );
  assert(admin.ok);
});

Deno.test("WhatsApp: no administra, y reinicia el contexto pasadas 48 h", async () => {
  const adm = await invoke_wpp({ ...base, sesion: { atencion: "administrador" } }, { ejecutar: output() });
  assert(!adm.ok);
  const now = new Date("2026-12-06T12:00:00Z");
  const old = await invoke_wpp(
    { ...base, sesion: { atencion: "cliente", id: "c9" }, ultimaActividad: new Date("2026-12-01T00:00:00Z") },
    { ejecutar: output(), ahora: now },
  );
  assert(old.ok && old.reiniciada);
  const reciente = await invoke_wpp(
    { ...base, sesion: { atencion: "cliente", id: "c9" }, ultimaActividad: new Date("2026-12-06T10:00:00Z") },
    { ejecutar: output(), ahora: now },
  );
  assert(reciente.ok && !reciente.reiniciada);
  const cae = await invoke_wpp({ ...base, sesion: { atencion: "anonimo" } }, { ejecutar: output(3) });
  assert(!cae.ok);
});
