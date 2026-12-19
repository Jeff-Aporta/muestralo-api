#!/usr/bin/env -S deno run -A
/**
 * CONSULTAR LA BD DEL CHAT (la herramienta de trazabilidad).
 *
 * La conversación vive en la base del chat del nodo (`chat-<nodo>.sqlite`). Esta herramienta la
 * consulta **por la capa de DER** (nunca con SQL a mano) y devuelve texto legible.
 *
 * Uso:
 *   deno task consulta estado                 # un resumen: hilos, turnos, pendientes
 *   deno task consulta hilos                  # los hilos que hay
 *   deno task consulta historial <clave>      # los últimos mensajes de un hilo (chat:tema)
 *   deno task consulta reglas <clave>         # las reglas de un hilo
 *   deno task consulta sin-respuesta          # lo que se quedó a medias
 *   deno task consulta turnos-en-curso        # los turnos que siguen abiertos
 *   deno task consulta quien [<clave>]        # quién escribió en cada hilo
 *   deno task consulta --json <lo que sea>    # lo mismo, en JSON
 */
import { conectarBdChat, resolveBdChat } from "../src/core/db-connect.ts";
import type { ChatDatabase } from "../src/chat/chat-db.ts";

/** Los argumentos. */
function argumentos(): { consulta: string; dato: string | null; json: boolean } {
  const argv = Deno.args;
  const json = argv.includes("--json");
  const resto = argv.filter((a) => a !== "--json");
  return { consulta: resto[0] ?? "estado", dato: resto[1] ?? null, json };
}

const args = argumentos();

// Dónde está la base: la propia del nodo; si no, la antigua; si no, la del otro nodo.
const routes = resolveBdChat();
const bd = await conectarBdChat({ log: (m) => console.error(m) });

if (!bd) {
  console.error(`No se pudo abrir la BD del chat (${routes.ruta}). La conversación solo queda en el historial.`);
  Deno.exit(1);
}

const db = bd as unknown as ChatDatabase;

/** Imprime el resultado (en texto o en JSON). */
function leave(value: unknown): void {
  console.log(args.json ? JSON.stringify(value, null, 2) : formatea(value));
}

/** Un formateo legible (si no, se imprime el JSON). */
function formatea(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    if (!value.length) return "(nada)";
    return value.map((v) => `  ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join("\n");
  }
  if (value && typeof value === "object") {
    const rows = Object.entries(value as Record<string, unknown>);
    if (!rows.length) return "(nada)";
    return rows.map(([k, v]) => `  ${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join("\n");
  }
  return String(value ?? "");
}

switch (args.consulta) {
  case "estado": {
    const [threads, turns, sinResponse, pending] = await Promise.all([
      db.resumenPorHilo(),
      db.turnosPorEstado("en_curso", 100),
      db.sinRespuesta(100),
      db.pendientesPorHilo(100),
    ]);
    leave({
      hilo: routes.ruta,
      nodo: routes.rutas.nodo,
      otro: routes.rutas.otro,
      hilos: threads,
      turnos: turns,
      sinRespuesta: sinResponse,
      pendientes: pending,
    });
    break;
  }
  case "hilos": {
    leave(await db.resumenPorHilo());
    break;
  }
  case "historial": {
    const key = args.dato ?? "";
    if (!key) {
      console.error("Falta la clave del hilo (formato: chat_id:tema, por ejemplo 8707019767:0)");
      Deno.exit(2);
    }
    leave(await db.historialHilo(40, false, key));
    break;
  }
  case "reglas": {
    const key = args.dato ?? "";
    leave(await db.reglasHilo(key));
    break;
  }
  case "sin-respuesta": {
    leave(await db.sinRespuesta(100));
    break;
  }
  case "turnos-en-curso": {
    leave(await db.turnosEnCurso());
    break;
  }
  case "quien": {
    leave(await db.quienHablo(args.dato ?? null, 200));
    break;
  }
  default:
    console.error(
      `Consulta desconocida: ${args.consulta}. Use: estado · hilos · historial · reglas · sin-respuesta · turnos-en-curso · quien`,
    );
    Deno.exit(2);
}

await db.close();
