/**
 * EL MOTOR DEL BOT (recepción → interpretación → respuesta).
 *
 * QUÉ ES: la pieza que cose lo general: llega un update de Telegram, se normaliza, se decide QUÉ
 * hacer (sin modelo cuando se puede) y se contesta **en el tema donde llegó**.
 *
 * POR QUÉ ESTÁ ASÍ: lo que el bot CONTESTA con el modelo (el prompt, las herramientas, la sesión)
 * es de cada despliegue, así que aquí va **inyectado** (`contestar`, `comando`): el motor no sabe
 * qué modelo se usa ni qué sabe la app. Con un cliente falso y un `contestar` de mentira, el motor
 * se prueba entero sin red y sin cuota.
 *
 * LO QUE NO HACE (a propósito): no llama al modelo y no borra nada. Eso es de las capas de arriba (o del
 * despliegue), no del motor.
 *
 * LO QUE SÍ HACE (con lo que le inyectan): baja la nota de voz de Telegram y la transcribe con el módulo
 * compartido (`transcribir`), y responde con lo que se oyó. Si el STT falla, pide el mensaje por texto:
 * nunca se queda mudo.
 */
import type { ClienteTelegram } from "../channel/telegram-api.ts";
import { shortcut as shortcutPorDefecto } from "../chat/shortcuts.ts";
import { PIDE_TEXT, type Transcriptor } from "../channel/stt.ts";
import { type Decision, interpret, type MessageInterpretable, type RulesThread } from "../chat/interpretation.ts";
import { keyThread, registrarTopic } from "../chat/threads.ts";
import { type MessageReceived, normalizeUpdate, FingerprintRegistry } from "../channel/reception.ts";

/** Lo que el motor hizo con un update. */
export type HandledResult = {
  /** Qué pasó. */
  tipo:
    | "atendido" // se respondió
    | "tema" // era un mensaje de servicio (un tema nuevo)
    | "duplicado" // ya se había atendido
    | "ignorado" // no había nada que hacer
    | "media" // trae un medio: lo atiende el camino de los medios
    | "sin-contestar"; // se entendió, pero no había nada que decir
  /** La decisión que se took (si la hubo). */
  decision?: Decision;
  /** El mensaje normalizado (si lo hubo). */
  mensaje?: MessageReceived;
  /** El texto que se mandó (si se mandó algo). */
  response?: string;
};

/** El motor del bot. */
export type Motor = {
  /** Atiende UN update (devuelve qué hizo). */
  atender(update: unknown): Promise<HandledResult>;
  /** Atiende un lote de updates. */
  atenderLote(updates: unknown[]): Promise<HandledResult[]>;
  /** El bucle de recepción: pide updates y los atiende, hasta que se pare. */
  arrancar(op?: { parar?: () => boolean; esperar?: number }): Promise<void>;
  /** Las huellas ya atendidas (para no repetirlas). */
  readonly huellas: FingerprintRegistry;
};

/** Las opciones del motor. */
export type OptionsMotor = {
  /** La cliente de Telegram (en las pruebas, una falsa). */
  cliente: ClienteTelegram;
  /** El id del bot (para saber si el autor cita a este bot). */
  botId?: number | null;
  /** Las reglas del hilo (por clave `chat:tema`). Si no se dan, no hay reglas. */
  reglas?: (key: string) => RulesThread | null;
  /** El camino rápido (por defecto, el de `src/shortcuts.ts`). */
  atajo?: (text: string) => { id: string; response: string } | null;
  /** Las órdenes del bot (`/algo`). Si no se dan, se avisa de que no hay ninguna. */
  comando?: (name: string, argumentos: string, message: MessageReceived) => Promise<string | null> | string | null;
  /** La respuesta con el MODELO (inyectada: aquí no se sabe qué modelo se usa). */
  contestar?: (message: MessageReceived, decision: Decision) => Promise<string | null> | string | null;
  /**
   * EL STT (inyectado): transcribe la nota de voz (la misma función compartida que usa el bot de WhatsApp).
   *
   * Sin él, la nota de voz no se transcribe: el bot pide el mensaje por texto (nunca se queda mudo).
   */
  transcribir?: Transcriptor;
  /** El offset de getUpdates (por dónde seguir). */
  offset?: number;
  /** Cuántos segundos se espera en cada poll (long polling). */
  timeoutS?: number;
  /** Las huellas ya atendidas (para no perderlas al reiniciar). */
  huellas?: FingerprintRegistry;
  /**
   * El aviso de que el bot sigue vivo (lo llama el motor en cada vuelta del bucle de recepción).
   *
   * QUÉ ES: un «latido» que el despliegue escribe donde quiere (el que vigila al bot lo mira para
   * saber si está vivo pero sordo). Va inyectado porque el motor no sabe de rutas ni de ficheros.
   */
  heartbeat?: () => void;
};

/** El mensaje normalizado, en la forma que entiende la interpretación. */
function aInterpretable(m: MessageReceived): MessageInterpretable {
  return {
    texto: m.texto,
    chatId: m.chatId,
    threadId: m.threadId,
    usuarioId: m.usuarioId,
    esGrupo: m.esGrupo,
    tieneMedio: m.tieneMedio,
    tieneCita: m.tieneCita,
    tipoChat: m.tipoChat,
  };
}

/**
 * Crea el motor.
 *
 * El motor NUNCA se queda mudo por un fallo de la cliente: si no se puede mandar la respuesta, se
 * anota el fallo y se sigue (el siguiente mensaje se atiende igual).
 */
export function createMotor(opt: OptionsMotor): Motor {
  const huellas = opt.huellas ?? new FingerprintRegistry();
  const shortcut = opt.atajo ?? ((text: string) => shortcutPorDefecto(text));
  let offset = opt.offset ?? 0;
  const timeoutS = opt.timeoutS ?? 25;

  /** Manda un texto al hilo donde llegó el mensaje (y nunca al chat equivocado). */
  const send = async (message: MessageReceived, text: string): Promise<string> => {
    try {
      await opt.cliente.sendMessage({ chat: message.chatId, thread: message.threadId }, text);
      return text;
    } catch {
      return "";
    }
  };

  /**
   * LA NOTA DE VOZ: se baja de Telegram (por su `file_id`) y se transcribe.
   *
   * Devuelve el texto transcrito, o `null` si no se pudo (sin STT, sin fichero, sin cuota): quien llama
   * avisa al autor y le pide el mensaje por texto.
   */
  const transcribirNote = async (message: MessageReceived): Promise<string | null> => {
    const transcriptor = opt.transcribir;
    if (!transcriptor || !message.archivoId) return null;
    try {
      const fichero = await opt.cliente.descargarArchivo(message.archivoId);
      const r = await transcriptor(fichero.datos, { nombre: fichero.nombre, tipo: fichero.tipo });
      if (!r.ok || !r.texto.trim()) return null;
      return r.texto.trim();
    } catch {
      // El STT o la descarga fallan: el bot pide el mensaje por texto (nunca se queda mudo).
      return null;
    }
  };

  const serve = async (update: unknown): Promise<HandledResult> => {
    const recepcion = normalizeUpdate(update, { botId: opt.botId ?? null });
    if (!recepcion) return { tipo: "ignorado" };

    // Un tema nuevo (mensaje de servicio del foro): se guarda su nombre y no hay nada más.
    if (recepcion.tipo === "tema") {
      try {
        registrarTopic(recepcion.chatId, recepcion.threadId, recepcion.nombre);
      } catch {
        // Si no se puede guardar, el bot sigue (el tema se照样á como "tema <id>").
      }
      return { tipo: "tema" };
    }

    let message = recepcion;

    // Idempotencia: el mismo mensaje no se atiende dos veces (la huella lleva la clave del hilo).
    if (huellas.visto(message.huella)) return { tipo: "duplicado" };
    huellas.marcar(message.huella);

    // LA NOTA DE VOZ: se baja de Telegram y se transcribe (STT gratis, el módulo compartido). Con el texto
    // transcrito se responde como con cualquier otro mensaje. Si no se puede transcribir, el bot PIDE EL
    // MENSAJE POR TEXTO: nunca se queda mudo.
    if (message.esNotaVoz && !message.texto) {
      const transcripcion = await transcribirNote(message);
      if (transcripcion) {
        message = { ...message, texto: transcripcion, tieneTexto: true };
      } else {
        const decisionVoice: Decision = { tipo: "media", motivo: "la nota de voz no se pudo transcribir" };
        // CON AGENTE, contesta el agente (sabe que la nota no se pudo transcribir): nunca un texto enlatado.
        const outputVoice = opt.contestar ? await opt.contestar(message, decisionVoice) : PIDE_TEXT;
        if (outputVoice === null || outputVoice === undefined) return { tipo: "sin-contestar", decision: decisionVoice, mensaje: message };
        const response = await send(message, String(outputVoice));
        return { tipo: "atendido", decision: decisionVoice, mensaje: message, response: response };
      }
    }

    const key = keyThread(message.chatId, message.threadId);
    const rules = opt.reglas?.(key) ?? null;
    const decision = interpret(aInterpretable(message), { reglas: rules, atajo: shortcut });

    switch (decision.tipo) {
      case "ignorar":
        return { tipo: "ignorado", decision, mensaje: message };
      case "media":
        return { tipo: "media", decision, mensaje: message };
      // NUNCA UNA RESPUESTA ENLATADA A UNA PERSONA: si hay agente (`contestar`), la negativa y la cortesía las
      // redacta él, razonando sobre el mensaje real (la decisión va como contexto). El texto fijo solo queda
      // para un despliegue SIN agente (las pruebas del motor).
      case "negar": {
        const output = opt.contestar ? await opt.contestar(message, decision) : decision.motivo;
        if (output === null || output === undefined) return { tipo: "sin-contestar", decision, mensaje: message };
        const response = await send(message, String(output));
        return { tipo: "atendido", decision, mensaje: message, response: response };
      }
      case "atajo": {
        const output = opt.contestar ? await opt.contestar(message, decision) : decision.response;
        if (output === null || output === undefined) return { tipo: "sin-contestar", decision, mensaje: message };
        const response = await send(message, String(output));
        return { tipo: "atendido", decision, mensaje: message, response: response };
      }
      case "comando": {
        let output = await opt.comando?.(decision.comando, decision.argumentos, message);
        // Una orden que el despliegue no atiende la contesta el agente (no un aviso fijo).
        if ((output === null || output === undefined) && opt.contestar) output = await opt.contestar(message, decision);
        if (output === null || output === undefined) {
          return { tipo: "sin-contestar", decision, mensaje: message };
        }
        const response = await send(message, String(output));
        return { tipo: "atendido", decision, mensaje: message, response: response };
      }
      case "modelo": {
        const output = await opt.contestar?.(message, decision);
        if (output === null || output === undefined) {
          return { tipo: "sin-contestar", decision, mensaje: message };
        }
        const response = await send(message, String(output));
        return { tipo: "atendido", decision, mensaje: message, response: response };
      }
      default:
        return { tipo: "ignorado", decision, mensaje: message };
    }
  };

  return {
    huellas,
    atender: serve,
    async atenderLote(updates: unknown[]) {
      const output: HandledResult[] = [];
      for (const u of updates) {
        const update = u as { update_id?: number };
        if (typeof update?.update_id === "number" && update.update_id >= offset) offset = update.update_id + 1;
        output.push(await serve(u));
      }
      return output;
    },
    async arrancar(op: { parar?: () => boolean; esperar?: number } = {}) {
      const parar = op.parar ?? (() => false);
      while (!parar()) {
        // El latido: el bot dice que sigue vivo en CADA vuelta. Si se cuelga dentro del poll (se
        // quedó esperando), el latido deja de renovarse y quien vigila lo reinicia (la señal de
        // «vivo pero sordo»). Un fallo al escribir el latido nunca tumba al bot.
        try {
          opt.heartbeat?.();
        } catch {
          // El latido es una ayuda, no una condición de vida.
        }
        let updates: unknown[] = [];
        try {
          updates = await opt.cliente.getUpdates(offset, timeoutS);
        } catch {
          // Si la API falla, se espera un poco y se vuelve a intentar: el bot no se cae.
          await new Promise((r) => setTimeout(r, op.esperar ?? 3000));
          continue;
        }
        if (!updates.length) continue;
        await this.atenderLote(updates);
      }
    },
  };
}
