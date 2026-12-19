/**
 * LA INTERPRETACIÓN DEL MENSAJE (la capa 1: determinista, sin modelo).
 *
 * QUÉ ES: la decisión de QUÉ HAY QUE HACER con un mensaje que acaba de entrar, ANTES de llamar al
 * modelo. Es determinista a propósito: el bot contesta al instante lo que no necesita pensar, y NIEGA
 * al instante lo que no cumple las reglas del hilo (sin gastar un turno de modelo ni un solo token).
 *
 * EL ORDEN (no se cambia, es el que el autor usa):
 *   1. Sin texto (solo un medio): se responde "media" (lo atiende el camino de los medios).
 *   2. El hilo está cerrado: se ignora (y se dice por qué).
 *   3. Una regla del hilo lo prohíbe: se NIEGA (y no se llama al modelo).
 *   4. Un atajo (cortesía, "vale", "hola"): se contesta AL INSTANTE, sin modelo.
 *   5. Una orden del bot (`/algo`): la ejecuta el bot, sin modelo.
 *   6. Todo lo demás: se llama al modelo.
 *
 * POR QUÉ ESTO VIVE AQUÍ: es lo GENERAL del bot (lo mismo para cualquier app). Lo que el bot ATIENDA
 * con el modelo (su prompt, sus herramientas) es de cada despliegue.
 */

/**
 * Un mensaje ya normalizado (lo que produce la recepción).
 *
 * Es un SUBCONJUNTO de lo que devuelve `src/reception.ts`: así esta capa se puede probar (y
 * reutilizar) sin la recepción entera.
 */
export type MessageInterpretable = {
  /** El texto (puede venir vacío si el mensaje es solo un medio). */
  texto: string;
  /** El chat donde llegó. */
  chatId: number;
  /** El tema (0 = el chat privado o el tema general). */
  threadId: number;
  /** Quién escribe. */
  usuarioId: number;
  /** Si quien escribe es el autor (el dueño del bot). */
  esOwner?: boolean;
  /** Si el mensaje viene en un grupo. */
  esGrupo?: boolean;
  /** Si el chat es de un cliente (modo cliente). */
  esCliente?: boolean;
  /** Si el mensaje trae un medio (foto, vídeo, nota de voz, documento). */
  tieneMedio?: boolean;
  /** El tipo de chat que dice Telegram ("private", "group", "supergroup"). */
  tipoChat?: string;
  /** Si el mensaje responde a otro (una cita). */
  tieneCita?: boolean;
};

/** Las reglas de un hilo (la capa 1: las fija el autor con `/reglas set`). */
export type RulesThread = {
  /** Si el hilo está cerrado: no se atiende nada. */
  cerrado?: boolean;
  /** Patrones (expresión regular) que NO se pueden hacer aquí: se niegan al instante. */
  prohibe?: string[];
  /** Patrones que SÍ se pueden hacer aquí (si está vacío: se permite todo lo que no esté prohibido). */
  permite?: string[];
};

/** Lo que hay que hacer con el mensaje. */
export type Decision =
  | { tipo: "media"; motivo: string }
  | { tipo: "ignorar"; motivo: string }
  | { tipo: "negar"; motivo: string; regla: string }
  | { tipo: "atajo"; id: string; response: string }
  | { tipo: "comando"; comando: string; argumentos: string }
  | { tipo: "modelo"; texto: string };

/** El atajo que casa con un texto (lo devuelve el camino rápido). */
export type Shortcut = { id: string; response: string };

/** Una expresión regular segura (si el patrón está mal, no casa con nada). */
function expression(patron: string): RegExp | null {
  try {
    return new RegExp(patron, "iu");
  } catch {
    return null;
  }
}

/**
 * Decide qué hacer con el mensaje.
 *
 * `atajo` es la función del camino rápido (si no hay atajos, `null`).
 */
export function interpret(
  message: MessageInterpretable,
  op: { reglas?: RulesThread | null; atajo?: (text: string) => Shortcut | null } = {},
): Decision {
  const text = String(message.texto ?? "").trim();
  const rules = op.reglas ?? null;

  // 1. Un hilo cerrado no se atiende (pero tampoco se avisa: el autor lo cerró).
  if (rules?.cerrado) return { tipo: "ignorar", motivo: "el hilo está cerrado" };

  // 2. Sin texto: hay un medio (lo atiende el camino de los medios).
  if (!text) {
    if (message.tieneMedio) return { tipo: "media", motivo: "el mensaje trae un medio" };
    return { tipo: "ignorar", motivo: "el mensaje no tiene texto" };
  }

  // 3. LAS REGLAS DEL HILO: se comprueban ANTES de llamar al modelo (es lo que hace el bot al instante).
  if (rules) {
    for (const patron of rules.prohibe ?? []) {
      const rx = expression(patron);
      if (rx && rx.test(text)) {
        return { tipo: "negar", motivo: "la petición no cumple las reglas de este tema", regla: patron };
      }
    }
    const permite = (rules.permite ?? []).filter(Boolean);
    if (permite.length) {
      const casa = permite.some((patron) => {
        const rx = expression(patron);
        return rx ? rx.test(text) : false;
      });
      if (!casa) {
        return { tipo: "negar", motivo: "la petición no cumple las reglas de este tema", regla: permite.join(" | ") };
      }
    }
  }

  // 4. EL CAMINO RÁPIDO: las cortesías se contestan al instante (milisegundos, sin modelo).
  const shortcut = op.atajo?.(text) ?? null;
  if (shortcut) return { tipo: "atajo", id: shortcut.id, response: shortcut.response };

  // 5. LAS ÓRDENES DEL BOT: las ejecuta el bot, no el modelo.
  if (/^\/[a-z][\w-]*/i.test(text)) {
    const withoutSlash = text.slice(1);
    const corte = withoutSlash.search(/\s/);
    const comando = (corte === -1 ? withoutSlash : withoutSlash.slice(0, corte)).toLowerCase();
    const argumentos = (corte === -1 ? "" : withoutSlash.slice(corte + 1)).trim();
    return { tipo: "comando", comando, argumentos };
  }

  // 6. TODO LO DEMÁS: lo piensa el modelo (con las reglas del perfil y las del hilo ya dentro).
  return { tipo: "modelo", texto: text };
}
