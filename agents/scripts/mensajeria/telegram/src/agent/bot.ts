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
import { atajo as atajoPorDefecto } from "../chat/shortcuts.ts";
import { PIDE_TEXTO, type Transcriptor } from "../channel/stt.ts";
import { type Decision, interpretar, type MensajeInterpretable, type ReglasHilo } from "../chat/interpretation.ts";
import { claveHilo, registrarTema } from "../chat/threads.ts";
import { type MensajeRecibido, normalizarUpdate, RegistroHuellas } from "../channel/reception.ts";

/** Lo que el motor hizo con un update. */
export type ResultadoAtendido = {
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
  mensaje?: MensajeRecibido;
  /** El texto que se mandó (si se mandó algo). */
  respuesta?: string;
};

/** El motor del bot. */
export type Motor = {
  /** Atiende UN update (devuelve qué hizo). */
  atender(update: unknown): Promise<ResultadoAtendido>;
  /** Atiende un lote de updates. */
  atenderLote(updates: unknown[]): Promise<ResultadoAtendido[]>;
  /** El bucle de recepción: pide updates y los atiende, hasta que se pare. */
  arrancar(op?: { parar?: () => boolean; esperar?: number }): Promise<void>;
  /** Las huellas ya atendidas (para no repetirlas). */
  readonly huellas: RegistroHuellas;
};

/** Las opciones del motor. */
export type OpcionesMotor = {
  /** La cliente de Telegram (en las pruebas, una falsa). */
  cliente: ClienteTelegram;
  /** El id del bot (para saber si el autor cita a este bot). */
  botId?: number | null;
  /** Las reglas del hilo (por clave `chat:tema`). Si no se dan, no hay reglas. */
  reglas?: (clave: string) => ReglasHilo | null;
  /** El camino rápido (por defecto, el de `src/atajos.ts`). */
  atajo?: (texto: string) => { id: string; respuesta: string } | null;
  /** Las órdenes del bot (`/algo`). Si no se dan, se avisa de que no hay ninguna. */
  comando?: (nombre: string, argumentos: string, mensaje: MensajeRecibido) => Promise<string | null> | string | null;
  /** La respuesta con el MODELO (inyectada: aquí no se sabe qué modelo se usa). */
  contestar?: (mensaje: MensajeRecibido, decision: Decision) => Promise<string | null> | string | null;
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
  huellas?: RegistroHuellas;
  /**
   * El aviso de que el bot sigue vivo (lo llama el motor en cada vuelta del bucle de recepción).
   *
   * QUÉ ES: un «latido» que el despliegue escribe donde quiere (el que vigila al bot lo mira para
   * saber si está vivo pero sordo). Va inyectado porque el motor no sabe de rutas ni de ficheros.
   */
  latido?: () => void;
};

/** El mensaje normalizado, en la forma que entiende la interpretación. */
function aInterpretable(m: MensajeRecibido): MensajeInterpretable {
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
export function crearMotor(opt: OpcionesMotor): Motor {
  const huellas = opt.huellas ?? new RegistroHuellas();
  const atajo = opt.atajo ?? ((texto: string) => atajoPorDefecto(texto));
  let offset = opt.offset ?? 0;
  const timeoutS = opt.timeoutS ?? 25;

  /** Manda un texto al hilo donde llegó el mensaje (y nunca al chat equivocado). */
  const enviar = async (mensaje: MensajeRecibido, texto: string): Promise<string> => {
    try {
      await opt.cliente.sendMessage({ chat: mensaje.chatId, thread: mensaje.threadId }, texto);
      return texto;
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
  const transcribirNota = async (mensaje: MensajeRecibido): Promise<string | null> => {
    const transcriptor = opt.transcribir;
    if (!transcriptor || !mensaje.archivoId) return null;
    try {
      const fichero = await opt.cliente.descargarArchivo(mensaje.archivoId);
      const r = await transcriptor(fichero.datos, { nombre: fichero.nombre, tipo: fichero.tipo });
      if (!r.ok || !r.texto.trim()) return null;
      return r.texto.trim();
    } catch {
      // El STT o la descarga fallan: el bot pide el mensaje por texto (nunca se queda mudo).
      return null;
    }
  };

  const atender = async (update: unknown): Promise<ResultadoAtendido> => {
    const recepcion = normalizarUpdate(update, { botId: opt.botId ?? null });
    if (!recepcion) return { tipo: "ignorado" };

    // Un tema nuevo (mensaje de servicio del foro): se guarda su nombre y no hay nada más.
    if (recepcion.tipo === "tema") {
      try {
        registrarTema(recepcion.chatId, recepcion.threadId, recepcion.nombre);
      } catch {
        // Si no se puede guardar, el bot sigue (el tema se照样á como "tema <id>").
      }
      return { tipo: "tema" };
    }

    let mensaje = recepcion;

    // Idempotencia: el mismo mensaje no se atiende dos veces (la huella lleva la clave del hilo).
    if (huellas.visto(mensaje.huella)) return { tipo: "duplicado" };
    huellas.marcar(mensaje.huella);

    // LA NOTA DE VOZ: se baja de Telegram y se transcribe (STT gratis, el módulo compartido). Con el texto
    // transcrito se responde como con cualquier otro mensaje. Si no se puede transcribir, el bot PIDE EL
    // MENSAJE POR TEXTO: nunca se queda mudo.
    if (mensaje.esNotaVoz && !mensaje.texto) {
      const transcripcion = await transcribirNota(mensaje);
      if (transcripcion) {
        mensaje = { ...mensaje, texto: transcripcion, tieneTexto: true };
      } else {
        const decisionVoz: Decision = { tipo: "media", motivo: "la nota de voz no se pudo transcribir" };
        // CON AGENTE, contesta el agente (sabe que la nota no se pudo transcribir): nunca un texto enlatado.
        const salidaVoz = opt.contestar ? await opt.contestar(mensaje, decisionVoz) : PIDE_TEXTO;
        if (salidaVoz === null || salidaVoz === undefined) return { tipo: "sin-contestar", decision: decisionVoz, mensaje };
        const respuesta = await enviar(mensaje, String(salidaVoz));
        return { tipo: "atendido", decision: decisionVoz, mensaje, respuesta };
      }
    }

    const clave = claveHilo(mensaje.chatId, mensaje.threadId);
    const reglas = opt.reglas?.(clave) ?? null;
    const decision = interpretar(aInterpretable(mensaje), { reglas, atajo });

    switch (decision.tipo) {
      case "ignorar":
        return { tipo: "ignorado", decision, mensaje };
      case "media":
        return { tipo: "media", decision, mensaje };
      // NUNCA UNA RESPUESTA ENLATADA A UNA PERSONA: si hay agente (`contestar`), la negativa y la cortesía las
      // redacta él, razonando sobre el mensaje real (la decisión va como contexto). El texto fijo solo queda
      // para un despliegue SIN agente (las pruebas del motor).
      case "negar": {
        const salida = opt.contestar ? await opt.contestar(mensaje, decision) : decision.motivo;
        if (salida === null || salida === undefined) return { tipo: "sin-contestar", decision, mensaje };
        const respuesta = await enviar(mensaje, String(salida));
        return { tipo: "atendido", decision, mensaje, respuesta };
      }
      case "atajo": {
        const salida = opt.contestar ? await opt.contestar(mensaje, decision) : decision.respuesta;
        if (salida === null || salida === undefined) return { tipo: "sin-contestar", decision, mensaje };
        const respuesta = await enviar(mensaje, String(salida));
        return { tipo: "atendido", decision, mensaje, respuesta };
      }
      case "comando": {
        let salida = await opt.comando?.(decision.comando, decision.argumentos, mensaje);
        // Una orden que el despliegue no atiende la contesta el agente (no un aviso fijo).
        if ((salida === null || salida === undefined) && opt.contestar) salida = await opt.contestar(mensaje, decision);
        if (salida === null || salida === undefined) {
          return { tipo: "sin-contestar", decision, mensaje };
        }
        const respuesta = await enviar(mensaje, String(salida));
        return { tipo: "atendido", decision, mensaje, respuesta };
      }
      case "modelo": {
        const salida = await opt.contestar?.(mensaje, decision);
        if (salida === null || salida === undefined) {
          return { tipo: "sin-contestar", decision, mensaje };
        }
        const respuesta = await enviar(mensaje, String(salida));
        return { tipo: "atendido", decision, mensaje, respuesta };
      }
      default:
        return { tipo: "ignorado", decision, mensaje };
    }
  };

  return {
    huellas,
    atender,
    async atenderLote(updates: unknown[]) {
      const salida: ResultadoAtendido[] = [];
      for (const u of updates) {
        const update = u as { update_id?: number };
        if (typeof update?.update_id === "number" && update.update_id >= offset) offset = update.update_id + 1;
        salida.push(await atender(u));
      }
      return salida;
    },
    async arrancar(op: { parar?: () => boolean; esperar?: number } = {}) {
      const parar = op.parar ?? (() => false);
      while (!parar()) {
        // El latido: el bot dice que sigue vivo en CADA vuelta. Si se cuelga dentro del poll (se
        // quedó esperando), el latido deja de renovarse y quien vigila lo reinicia (la señal de
        // «vivo pero sordo»). Un fallo al escribir el latido nunca tumba al bot.
        try {
          opt.latido?.();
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
