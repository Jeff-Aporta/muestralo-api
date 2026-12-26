/**
 * EL DESPERTADOR: lo que despierta un `dsh` cuando llega un mensaje de WhatsApp.
 *
 * QUÉ HACE (lo observable, no el cómo):
 *
 *   - RECHAZA: si el despertador está apagado, si no hay app que atienda el número, si esa app está apagada o si
 *     no hay a quién dejar la recomendación, NO se despierta nada y NO se manda nada. El mensaje ya está guardado
 *     en la SQLite del bot (eso lo hizo el webhook, antes que esto).
 *   - PREGUNTA AL GUARDIÁN del CRM: si el mensaje está marcado, o no se pudo revisar, no se despierta nada y lo atiende una
 *     persona. Del historial, la sesión solo lee los mensajes del cliente que el guardián dio por normales.
 *   - DESPIERTA: abre UNA sesión de `dsh` ACOTADA: el perfil de la app, su carpeta como sitio de trabajo, un
 *     corte de tiempo y un CONTEXTO MÍNIMO (los md de la app + los últimos turnos + el mensaje que llegó).
 *   - DEJA RECOMENDACIONES: lo que devuelve son TEXTO y ACCIONES para el asesor. Se guardan en la SQLite del bot
 *     y se llevan al CRM. NUNCA se envían: el modo automático está apagado y el asesor decide.
 *
 * POR QUÉ ESTO EXISTE: lo único que queda despierto es el webhook. Cuando llega un mensaje, el bot no contesta:
 * abre una sesión corta que lee los md de la app (personalidad, cómo construir mensajes, catálogo, precios,
 * promociones) y deja recomendaciones para el CRM.
 */
import { join } from "@std/path";
import { log } from "../core/log.ts";
import { logFailure } from "../core/log.ts";
import {
  schemaRecomendaciones,
  type AppDef,
  type Config,
  type Despertador,
  type EntradaDespertador,
  type Recomendacion,
  type ResultadoDespertador,
} from "../core/schemas.ts";
import { asData, cleanTurns, clientMessages, type Guardian } from "../core/guard.ts";
import type { Launcher } from "./launcher.ts";
import type { ClienteCrm } from "../payments/crm-api.ts";

/** Lo que el despertador necesita (todo inyectado: las pruebas no lanzan procesos ni llaman a la red). */
export type DepsDespertador = {
  cfg: Config;
  launcher: Launcher;
  crm: ClienteCrm;
  apps: AppDef[];
  /** Dice si un mensaje es peligroso (se lo pregunta al CRM). */
  guardian: Guardian;
  /** El modelo (o pila de modelos) que se usa para la sesión. */
  modelo: string;
};

/** Los md de la app que se leen (como mucho, este número). */
export const MAX_FICHEROS_APP = 8;

/** Los caracteres de cada md (como mucho). */
export const MAX_CARACTERES_FICHERO = 8000;

/**
 * LOS MD DE LA APP: lo que el `dsh` lee de la carpeta de la app (la subcarpeta `agents` de la app).
 *
 * Es el contexto de la app: la personalidad, cómo se construyen los mensajes, el catálogo, los precios y las
 * promociones. Se lee lo que haya (si no hay md, solo queda el contrato y la personalidad del `app.yml`).
 */
export function readAppDocs(app: AppDef): string {
  const partes: string[] = [];
  let encontrados = 0;
  const visitar = (dir: string, profundidad: number): void => {
    if (encontrados >= MAX_FICHEROS_APP || profundidad > 3) return;
    let entradas: Deno.DirEntry[];
    try {
      entradas = [...Deno.readDirSync(dir)];
    } catch {
      return;
    }
    for (const e of entradas.sort((a, b) => a.name.localeCompare(b.name))) {
      if (encontrados >= MAX_FICHEROS_APP) return;
      const ruta = join(dir, e.name);
      if (e.isDirectory) {
        visitar(ruta, profundidad + 1);
        continue;
      }
      if (!e.name.toLowerCase().endsWith(".md")) continue;
      let texto = "";
      try {
        texto = Deno.readTextFileSync(ruta);
      } catch {
        continue;
      }
      encontrados++;
      partes.push(`### ${e.name}\n${texto.slice(0, MAX_CARACTERES_FICHERO)}`);
    }
  };
  visitar(join(app.carpeta, "agents"), 0);
  return partes.join("\n\n");
}

/** El prompt de la sesión acotada: qué es la app, qué se pregunta y en qué formato se contesta. */
export function buildPrompt(app: AppDef, docs: string, e: EntradaDespertador): string {
  const historial = e.turnos.map((t) => `${t.role === "user" ? "Cliente" : "Asesor"}: ${t.content}`).join("\n");
  return [
    `Eres el asesor de ${app.nombre}. Te dejan una RECOMENDACIÓN para un asesor humano del CRM: NUNCA envías nada.`,
    "",
    "## Contexto de la app",
    app.contrato.trim(),
    "",
    "## Personalidad",
    app.personalidad.trim(),
    docs ? `\n## Documentos de la app\n${docs}` : "",
    "",
    "## Conversación (últimos turnos)",
    historial ? asData(historial) : "(no hay turnos anteriores)",
    "",
    "## Mensaje que acaba de llegar",
    e.texto ? asData(e.texto) : "(sin texto: es una nota de voz o un medio)",
    "",
    "## Lo que tienes que devolver",
    "Responde SOLO con un JSON de esta forma, sin texto antes ni después:",
    '{"recomendaciones":[{"tipo":"texto|accion","clave":"respuesta|tono|ortografia|plantilla|carrito.agregar|cobro.generar|etiqueta|tiquete","texto":"...","motivo":"...","datos":{"clave":"valor"}}]}',
    "",
    "Reglas:",
    "- Máximo 6 recomendaciones y solo las que el mensaje pida de verdad.",
    "- Si el mensaje no pide nada, devuelve una lista vacía.",
    "- Los importes y los nombres de producto van LITERALES: no los inventes ni los calcules de memoria.",
    "- El texto va en el idioma en que escribió el cliente.",
    "- No redactes la respuesta final como si fueras a mandarla: es una propuesta para que el asesor la acepte, la edite o la descarte.",
  ].filter(Boolean).join("\n");
}

/**
 * EL JSON DEL MODELO: el `dsh` puede devolver el JSON suelto o dentro de un bloque de código.
 *
 * Se busca el primer objeto que parsea; si no hay, se devuelve `null` (y el despertador lo dice).
 */
export function parseRecomendaciones(texto: string): Recomendacion[] | null {
  const limpio = texto.trim();
  const candidatos: string[] = [];
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(limpio);
  if (fence?.[1]) candidatos.push(fence[1].trim());
  const primero = limpio.indexOf("{");
  const ultimo = limpio.lastIndexOf("}");
  if (primero >= 0 && ultimo > primero) candidatos.push(limpio.slice(primero, ultimo + 1));
  for (const c of candidatos) {
    let bruto: unknown;
    try {
      bruto = JSON.parse(c);
    } catch {
      continue;
    }
    const r = schemaRecomendaciones.safeParse(bruto);
    if (r.success) return r.data.recomendaciones;
  }
  return null;
}

/**
 * EL DESPERTADOR: por cada mensaje nuevo, decide si lo rechaza o despierta una sesión acotada.
 */
export function createDespertador(deps: DepsDespertador): Despertador {
  return async (e: EntradaDespertador): Promise<ResultadoDespertador> => {
    if (!deps.cfg.despertadorActivo) return { estado: "rechazado", motivo: "el despertador esta apagado", n: 0 };
    const app = deps.apps.find((a) => a.slug === e.slugApp);
    if (!app) return { estado: "rechazado", motivo: `no hay app que atienda el numero (${e.slugApp})`, n: 0 };
    if (!app.activo) return { estado: "rechazado", motivo: `la app ${app.slug} esta apagada`, n: 0 };
    if (!deps.crm.hay) return { estado: "rechazado", motivo: "no hay CRM donde dejar la recomendacion", n: 0 };
    const { clase, limpios } = await deps.guardian({ icuenta: e.iphone, wamid: e.wamid, previos: clientMessages(e.turnos, e.wamid) });
    if (clase !== "normal") return { estado: "rechazado", motivo: clase ? `mensaje marcado (${clase})` : "sin revisar: lo atiende una persona", n: 0 };
    const docs = readAppDocs(app);
    const prompt = buildPrompt(app, docs, { ...e, turnos: cleanTurns(e.turnos, limpios) });
    const recorte = Math.max(2000, deps.cfg.despertadorMaxChars);
    const contexto = prompt.length > recorte ? prompt.slice(0, recorte) : prompt;
    let salida = "";
    try {
      const r = await deps.launcher({
        modelo: deps.modelo,
        perfil: app.perfil,
        prompt: contexto,
        timeoutMs: deps.cfg.despertadorTimeoutMs,
        cwd: app.carpeta,
      });
      salida = r.texto;
    } catch (err) {
      logFailure("despertador_sesion", err, { app: app.slug, iconversacion: e.iconversacion });
      return { estado: "error", motivo: "la sesion del asesor no pudo abrirse", n: 0 };
    }
    const lista = parseRecomendaciones(salida);
    if (!lista) {
      log("despertador_sin_json", { app: app.slug, iconversacion: e.iconversacion, chars: salida.length });
      return { estado: "error", motivo: "la sesion del asesor no devolvio recomendaciones", n: 0 };
    }
    try {
      await deps.crm.pedir("/wpp/recomendaciones", {
        metodo: "POST",
        iapp: app.iapp,
        token: deps.cfg.crmToken,
        cuerpo: {
          iapp: app.iapp,
          app: app.slug,
          icuenta: e.iphone,
          iconversacion: e.iconversacion,
          telefono: e.telefono,
          wamid: e.wamid,
          recomendaciones: lista,
        },
      });
    } catch (err) {
      logFailure("despertador_crm", err, { app: app.slug, iconversacion: e.iconversacion });
      return { estado: "error", motivo: "el CRM no recibio las recomendaciones", n: lista.length };
    }
    log("despertador_recomendacion", { app: app.slug, iconversacion: e.iconversacion, n: lista.length });
    return { estado: "recomendado", motivo: "recomendaciones para el asesor", n: lista.length };
  };
}
