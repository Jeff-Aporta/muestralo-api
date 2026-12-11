/**
 * invoke.test.ts — LA INVOCACIÓN DEL ASISTENTE: sesión, vigencia de 48 h, perfil concatenado y autorización.
 * No lanza `dsh`: el ejecutor se inyecta.
 */
import { assert, assertEquals } from "@std/assert";
import {
  autorizadoTelegram,
  comandoDe,
  type EntradaInvocacion,
  invoke_tg,
  invoke_wpp,
  MENSAJE_SIN_PERMISOS,
  perfilDe,
  resolverSesion,
  vigenciaSesion,
} from "../agents/assistant-cli/invoke.ts";

const base: Omit<EntradaInvocacion, "sesion"> = {
  appNombre: "Tienda de Prueba",
  iapp: "prueba",
  appDir: "./app",
  mensaje: "Hola, ¿cómo va mi pedido?",
};
const salida = (codigo = 0) => (): Promise<{ codigo: number; salida: string }> =>
  Promise.resolve({ codigo, salida: "respuesta" });

Deno.test("la sesión: un JWT válido de admin es administrador; uno inválido no sube de nivel", async () => {
  const verificar = (t: string) => t === "bueno" ? { sub: "u1", rol: "admin" } : t === "cliente" ? { sub: "c9" } : null;
  assertEquals((await resolverSesion({ jwt: "bueno", verificar })).atencion, "administrador");
  assertEquals((await resolverSesion({ jwt: "cliente", verificar })).atencion, "cliente");
  assertEquals((await resolverSesion({ jwt: "falso", verificar })).atencion, "anonimo");
  assertEquals((await resolverSesion({ jwt: "falso", verificar, clienteDelNumero: "c7" })).id, "c7");
  assertEquals((await resolverSesion({ verificar })).atencion, "anonimo");
});

Deno.test("la sesión vive 48 horas de inactividad", () => {
  const ahora = new Date("2026-12-06T12:00:00Z");
  assertEquals(vigenciaSesion(undefined, ahora), "reiniciar");
  assertEquals(vigenciaSesion(new Date("2026-12-05T12:00:00Z"), ahora), "reanudar");
  assertEquals(vigenciaSesion(new Date("2026-12-04T12:00:00Z"), ahora), "reanudar", "justo 48 h: aún vigente");
  assertEquals(vigenciaSesion(new Date("2026-12-04T11:59:00Z"), ahora), "reiniciar");
});

Deno.test("el perfil concatena el común y el del canal, sin frontmatter", async () => {
  const wpp = await perfilDe("wpp");
  // Lo común («asistente») y lo del canal («WhatsApp»), sin el frontmatter.
  assert(wpp.includes("asistente") && wpp.includes("WhatsApp"), "el perfil lleva lo común y lo del canal");
  assert(!wpp.startsWith("---"));
  const tg = await perfilDe("tg");
  assert(tg.includes("asistente") && tg.includes("Telegram") && tg.includes("administración"));
});

Deno.test("el comando quema el modelo, ata la app y pasa el contexto de la sesión", async () => {
  const c = await comandoDe("wpp", { ...base, sesion: { atencion: "cliente", id: "c9" } }, { overlaysDir: "/ov" });
  assertEquals(c.env["DSH_MODELO"], "minimax-m3");
  assertEquals(c.env["DSH_ESFUERZO"], "low");
  assertEquals(c.env["DSH_APP"], "prueba");
  assert(c.args.includes("/ov/minimax-m3-low.patch.yml"));
  const prompt = c.args.at(-1) ?? "";
  assert(
    prompt.includes("Tienda de Prueba") && prompt.includes("--cliente c9") && prompt.includes("¿cómo va mi pedido?"),
  );
  const t = await comandoDe("tg", { ...base, sesion: { atencion: "administrador", id: "u1" } });
  assertEquals(t.env["DSH_MODELO"], "minimax-m3.1-flash");
});

Deno.test("Telegram solo responde al administrador autorizado", async () => {
  assertEquals(autorizadoTelegram("1", ["1", "2"]), true);
  assertEquals(autorizadoTelegram("3", ["1", "2"]), false);
  const ajeno = await invoke_tg(
    { ...base, sesion: { atencion: "administrador" }, telegramId: "3", administradoresTelegram: ["1"] },
    { ejecutar: salida() },
  );
  assert(!ajeno.ok);
  assertEquals(ajeno.respuesta, MENSAJE_SIN_PERMISOS);
  const admin = await invoke_tg(
    { ...base, sesion: { atencion: "administrador" }, telegramId: "1", administradoresTelegram: ["1"] },
    { ejecutar: salida() },
  );
  assert(admin.ok);
});

Deno.test("WhatsApp: no administra, y reinicia el contexto pasadas 48 h", async () => {
  const adm = await invoke_wpp({ ...base, sesion: { atencion: "administrador" } }, { ejecutar: salida() });
  assert(!adm.ok);
  const ahora = new Date("2026-12-06T12:00:00Z");
  const vieja = await invoke_wpp(
    { ...base, sesion: { atencion: "cliente", id: "c9" }, ultimaActividad: new Date("2026-12-01T00:00:00Z") },
    { ejecutar: salida(), ahora },
  );
  assert(vieja.ok && vieja.reiniciada);
  const reciente = await invoke_wpp(
    { ...base, sesion: { atencion: "cliente", id: "c9" }, ultimaActividad: new Date("2026-12-06T10:00:00Z") },
    { ejecutar: salida(), ahora },
  );
  assert(reciente.ok && !reciente.reiniciada);
  const cae = await invoke_wpp({ ...base, sesion: { atencion: "anonimo" } }, { ejecutar: salida(3) });
  assert(!cae.ok);
});
