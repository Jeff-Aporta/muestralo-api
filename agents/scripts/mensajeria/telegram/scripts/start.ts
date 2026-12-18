#!/usr/bin/env -S deno run -A
/**
 * ARRANCAR EL BOT (el servicio de producción).
 *
 * Qué hace: levanta el motor (recepción → interpretación → respuesta), conecta con Telegram y, para
 * lo que necesita pensar, llama al perfil de DSH (que es el que trae las reglas y el modelo MiniMax
 * del inbox: ver REGLAS.md §1).
 *
 * El entorno lo dice TODO (plantillas/telegram.env.ejemplo). Si falta el token, el bot lo dice y
 * sale: es mejor que quedarse mudo.
 */
import { crearCliente } from "../src/channel/telegram-api.ts";
import { crearMotor } from "../src/agent/bot.ts";
import { cargarConfig, resumenConfig } from "../src/core/config.ts";
import { escribirLatido } from "../src/core/heartbeat.ts";
import { log } from "../src/core/log.ts";
import { PIDE_RAZONAMIENTO, preguntarDsh } from "../src/agent/model.ts";
import { claveHilo } from "../src/chat/threads.ts";
import { crearTranscriptor } from "../src/channel/stt.ts";
import { cargarPersonalidad } from "../src/agent/personality.ts";
import fs from "node:fs";
import path from "node:path";

const cfg = cargarConfig(process.cwd());

/** La personalidad del asistente (de `agents/assistant-cli/`). */
const P = cargarPersonalidad();

log.info("arrancando el bot", resumenConfig(cfg) as Record<string, unknown>);

if (!cfg.token) {
  log.error("arranque: falta TELEGRAM_TOKEN (el bot no puede hablar con Telegram). Revise el fichero de entorno.");
  Deno.exit(1);
}

/** Las sesiones de DSH: una por hilo (`chat:tema` → id de sesión). */
const FICHERO_SESIONES = path.join(cfg.estadoDir, "sesiones.json");

/** Lee las sesiones guardadas. */
function leerSesiones(): Record<string, string> {
  try {
    const dato = JSON.parse(fs.readFileSync(FICHERO_SESIONES, "utf8")) as unknown;
    return dato && typeof dato === "object" ? (dato as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** Guarda las sesiones. */
function guardarSesiones(mapa: Record<string, string>): void {
  try {
    fs.mkdirSync(path.dirname(FICHERO_SESIONES), { recursive: true });
    fs.writeFileSync(FICHERO_SESIONES, JSON.stringify(mapa, null, 1));
  } catch {
    // Si no se puede guardar, el hilo empieza una sesión nueva (no se pierde nada grave).
  }
}

const sesiones = leerSesiones();

const cliente = crearCliente({
  token: cfg.token,
  base: cfg.apiBase,
  timeoutMs: 60_000,
});

// La identidad real del bot (para saber si el autor cita a este bot).
let botId: number | null = null;
try {
  const me = await cliente.getMe();
  botId = Number((me as { id?: number })?.id ?? 0) || null;
  log.info("identidad del bot", { bot_id: botId, nombre: (me as { username?: string })?.username ?? null });
} catch (e) {
  log.aviso("no se pudo saber la identidad del bot (se sigue igual)", {
    error: e instanceof Error ? e.message : String(e),
  });
}

const motor = crearMotor({
  cliente,
  botId,
  // EL STT: la nota de voz se transcribe con el módulo COMPARTIDO (ia-gratis de deno-utils), el mismo que
  // usa el bot de WhatsApp. Las llaves se leen de los ficheros que declara la configuración.
  transcribir: crearTranscriptor({ archivos: cfg.sttArchivos }),
  // El latido: el bot dice que sigue vivo (lo escribe en la carpeta de estado). Quien vigila al
  // bot lo mira: si está vivo pero el latido no se renueva, está sordo y hay que reiniciarlo.
  latido: () => escribirLatido(cfg.estadoDir),
  // Las órdenes del bot: este despliegue no tiene propias; las contesta el AGENTE (nunca un aviso fijo).
  comando: () => null,
  // TODO lo que se le contesta a una persona lo redacta el AGENTE (MiniMax por dsh; si no hay cupo, el respaldo
  // gratis, que también razona). Antes de la respuesta se muestra su HILO DE PENSAMIENTO en un mensaje
  // «Pensando…» que se va editando mientras piensa y que al final dice qué modelo respondió.
  contestar: async (mensaje, decision) => {
    const clave = claveHilo(mensaje.chatId, mensaje.threadId);
    // LA PERSONALIDAD: la de `agents/assistant-cli/` (lo común y lo del canal). No está escrita aquí: el bot la
    // lee de los `.md`, así que cambiar el tono es editar un fichero, no desplegar código.
    const prompt = [
      P.seccion("Qué es un asistente aquí", "Eres el bot de Telegram del estudio."),
      `Tono: ${P.seccion("Tono", "Español neutro y natural, sin emojis, frases cortas.")} ${P.seccion("Trato", "Trato de «usted».", true)}`,
      P.seccion("Reglas del canal", "- Contesta solo a lo que se te pregunte, en el hilo en el que te lo preguntaron.", true),
      ...contextoDeDecision(decision),
      "",
      `Mensaje del autor (hilo ${clave}):`,
      mensaje.texto || "(sin texto)",
      "",
      PIDE_RAZONAMIENTO,
    ].join("\n");
    const pensando = await crearPensando(mensaje.chatId, mensaje.threadId);
    const r = await preguntarDsh(prompt, {
      bin: cfg.dshBin,
      cwd: cfg.dshCwd,
      perfil: cfg.perfil,
      envFile: process.env.DSH_ENV ?? undefined,
      sesionId: sesiones[clave] ?? null,
      timeoutMs: cfg.dshTimeoutMs,
      pila: cfg.pila,
      alPensar: (p) => pensando.actualizar(p),
    });
    // El DSH dice qué sesión ha creado: se guarda para que el hilo continúe donde lo dejó.
    if (r.sesionId && r.sesionId !== sesiones[clave]) {
      sesiones[clave] = r.sesionId;
      guardarSesiones(sesiones);
    }
    await pensando.cerrar(r.pensamiento ?? "", nombreModelo(r.modelo, cfg.dshBin), r.ok);
    log.info("turno del agente", {
      hilo: clave,
      decision: decision.tipo,
      ok: r.ok,
      modelo: r.modelo ?? null,
      pensamiento_chars: (r.pensamiento ?? "").length,
      respuesta_chars: r.texto.length,
    });
    if (!r.ok) {
      // Ningún modelo contestó (ni MiniMax ni el respaldo gratis): el fallo ya se ve en el mensaje de
      // razonamiento. No se inventa una respuesta enlatada.
      log.aviso("el agente no contestó", { hilo: clave, motivo: r.motivo ?? null });
      return null;
    }
    return r.texto;
  },
});

/** El contexto que el motor ya sabe del mensaje (cortesía, regla del tema, orden, nota de voz) para el agente. */
function contextoDeDecision(decision: { tipo: string; [k: string]: unknown }): string[] {
  switch (decision.tipo) {
    case "atajo":
      return ["", "Contexto: es un mensaje de cortesía o muy corto; contéstalo con naturalidad según lo que dice, en una frase."];
    case "negar":
      return ["", `Contexto: en este tema hay una regla que NO permite atender esta petición (${String(decision.motivo ?? "")}). Explícalo al autor con sus palabras y, si puede, dígale qué sí se puede hacer.`];
    case "comando":
      return ["", `Contexto: el autor escribió la orden «/${String(decision.comando ?? "")}», que este despliegue no tiene como orden propia. Atiéndala como una petición normal si tiene sentido, o explique qué puede hacer.`];
    case "media":
      return ["", `Contexto: ${String(decision.motivo ?? "el autor mandó un medio")}. Dígaselo y pídale lo que necesite para ayudarle.`];
    default:
      return [];
  }
}

/** El nombre legible del modelo que respondió (el alias que dice `dsh-modelo`). */
function nombreModelo(alias: string | null | undefined, bin: string): string {
  const a = String(alias ?? "").trim();
  if (a.startsWith("minimax")) return `MiniMax (${a})`;
  if (a === "nemo" || a === "nemo2") return `Nemotron gratis por OpenRouter (${a}, respaldo sin cupo MiniMax)`;
  if (a) return a;
  return bin.includes("dsh-modelo") ? "desconocido" : `el del perfil ${cfg.perfil}`;
}

/** Lo último del pensamiento que cabe en un mensaje de Telegram (4096 caracteres). */
function recorte(texto: string, max = 3500): string {
  const t = texto.trim();
  return t.length <= max ? t : `…${t.slice(-max)}`;
}

/**
 * EL MENSAJE «PENSANDO…»: se manda al empezar el turno y se edita (como mucho cada 2 s) con el hilo de
 * pensamiento del agente; al final queda el razonamiento completo (recortado) y el modelo que respondió.
 * Si Telegram falla, el turno sigue igual: mostrar el razonamiento es una ayuda, no una condición.
 */
async function crearPensando(chatId: number, threadId: number) {
  let id: number | null = null;
  try {
    const m = await cliente.sendMessage({ chat: chatId, thread: threadId }, "Pensando…");
    id = Number((m as { message_id?: number })?.message_id ?? 0) || null;
  } catch { /* sin mensaje de pensando */ }
  let ultimo = 0;
  let enCurso: Promise<unknown> = Promise.resolve();
  const editar = (texto: string) => {
    if (!id) return;
    enCurso = enCurso.then(() => cliente.editMessageText(chatId, id!, texto)).catch(() => {});
  };
  return {
    actualizar(p: string) {
      const ahora = Date.now();
      if (ahora - ultimo < 2000) return;
      ultimo = ahora;
      editar(`Pensando…\n\n${recorte(p)}`);
    },
    async cerrar(p: string, modelo: string, ok: boolean) {
      await enCurso;
      const cuerpo = p.trim() ? recorte(p) : "(el modelo no expuso su razonamiento en este turno)";
      const cabeza = ok ? `Razonamiento · respondió ${modelo}` : `Razonamiento · ningún modelo pudo responder (último: ${modelo})`;
      const texto = `${cabeza}\n\n${cuerpo}`;
      if (id) {
        editar(texto);
        await enCurso;
      } else {
        await cliente.sendMessage({ chat: chatId, thread: threadId }, texto).catch(() => {});
      }
    },
  };
}

log.info("el bot está escuchando");
await motor.arrancar({
  parar: () => Deno.args.includes("--una-vez"),
});
log.info("el bot se para");
