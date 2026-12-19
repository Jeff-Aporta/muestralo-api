/**
 * LOS DESCARTES (la parte general: resolver, preguntar yeo confirmar).
 *
 * QUÉ ES: el protocolo que el bot sigue cuando el autor pide descartar algo (un vídeo, una idea, un
 * archivo): resolver QUÉ es (sin adivinar), **preguntar antes de borrar** y dejar la PRUEBA de lo que
 * se borró.
 *
 * LAS REGLAS (del autor, y no se rompen):
 * 1. **CONFIRMAR SIEMPRE antes de borrar**: toda acción destructiva pide antes una confirmación de una
 *    línea, diciendo qué se va a borrar. Nada se borra hasta que el autor diga que sí.
 * 2. **Si hay dudas, se PREGUNTA**: nunca se borra de más. Si dos candidatos empatan, se pregunta cuál.
 * 3. **Los mensajes del AUTOR no se borran nunca**: el bot solo borra los suyos.
 * 4. **Nada se borra sin dejar prueba**: antes de borrar se guarda la ruta, el tamaño y el sha256.
 *
 * QUÉ ES GENERAL Y QUÉ NO: aquí está el protocolo (resolver, confirmar, prueba, qué mensajes se borran).
 * Lo que HAY que borrar de verdad (las carpetas del taller, la mesa, la cola) es de cada app: se le pasa
 * como un callback (`borrar`), y este módulo no sabe de vídeos ni de mesas.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** Normaliza un texto para comparar (sin acentos, en minúsculas, solo letras y números). */
export function normaliza(s: string): string {
  return String(s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Las palabras que sirven para buscar: las largas ("de", "la", "el" no cuentan). */
export function wordsKey(s: string): string[] {
  return normaliza(s).split(" ").filter((w) => w.length > 3);
}

/** Un elemento que se puede descartar (lo que el bot conoce: un vídeo, una idea, un archivo). */
export type ElementDescarte = {
  /** El identificador del elemento (el slug o el pid). */
  id: string;
  /** El título (lo que el autor ve). */
  titulo: string;
  /** El slug (normalizado). */
  slug?: string;
  /** El pid (si lo tiene). */
  pid?: string | null;
  /** Si el elemento lo creó el autor o el bot (para no borrar lo suyo sin más). */
  autor?: "autor" | "bot";
  /** La ruta donde vive (para la prueba). */
  ruta?: string | null;
};

/** El resultado de resolver una petición de descarte. */
export type ResolutionDescarte =
  | { ok: true; candidato: ElementDescarte; puntuacion: number; candidatos: ElementDescarte[] }
  | { ok: false; motivo: ReasonDescarte; candidatos: ElementDescarte[] };

/** Por qué no se pudo resolver (o por qué no se borra todavía). */
export type ReasonDescarte =
  | "sin-catalogo"
  | "no-hay-candidato"
  | "varios-candidatos"
  | "falta-confirmacion"
  | "cancelado";

/**
 * La puntuación de un candidato frente al texto pedido (cuanto más coincide, más alto).
 *
 * La citación manda: si el autor responde a un mensaje concreto, ese es el candidato.
 */
export function puntuar(candidato: ElementDescarte, opt: { texto?: string; cita?: string }): number {
  const title = normaliza(candidato.titulo);
  const slug = normaliza(candidato.slug ?? candidato.id);
  const pid = normaliza(candidato.pid ?? "");
  const order = normaliza(opt.texto ?? "");
  const citation = normaliza(opt.cita ?? "");
  let points = 0;

  if (citation) {
    if (slug && citation.includes(slug)) points += 60;
    if (title && citation.includes(title)) points += 50;
    if (pid && citation.includes(pid)) points += 60;
  }
  if (order) {
    if (slug && order === slug) points += 50;
    else if (slug && order.includes(slug)) points += 35;
    if (title && order === title) points += 40;
    else if (title && order.includes(title)) points += 25;
    for (const word of wordsKey(order)) {
      if (slug.includes(word)) points += 4;
      if (title.includes(word)) points += 3;
    }
  }
  if (candidato.pid && opt.texto && normaliza(opt.texto).includes(normaliza(candidato.pid))) points += 45;
  return points;
}

/**
 * El mínimo de puntos para dar algo por encontrado.
 *
 * Con menos, es una coincidencia floja (una palabra suelta): se dice que no se encuentra, para no
 * borrar de más. Por encima, la coincidencia es clara.
 */
export const MIN_POINTS = 10;

/**
 * Resuelve QUÉ se va a descartar.
 *
 * `catalogo` es lo que el bot conoce (lo que le da la app o el despliegue). Con más de un candidato
 * empatado, NO se elige: se devuelve `varios-candidatos` para que el bot pregunte.
 */
export function resolveDescarte(
  op: { catalogo: ElementDescarte[]; texto?: string; cita?: string; slug?: string; pid?: string | null },
): ResolutionDescarte {
  const catalogo = op.catalogo ?? [];
  if (!catalogo.length) return { ok: false, motivo: "sin-catalogo", candidatos: [] };

  // El autor puede dar el slug o el pid exactos.
  if (op.slug || op.pid) {
    const exact = catalogo.find((c) =>
      (op.slug && (c.slug === op.slug || c.id === op.slug)) ||
      (op.pid && c.pid && String(c.pid).startsWith(String(op.pid)))
    );
    if (exact) return { ok: true, candidato: exact, puntuacion: 100, candidatos: [exact] };
  }

  const withPoints = catalogo
    .map((c) => ({ c, p: puntuar(c, { texto: op.texto, cita: op.cita }) }))
    .filter((x) => x.p >= MIN_POINTS)
    .sort((a, b) => b.p - a.p);
  if (!withPoints.length) return { ok: false, motivo: "no-hay-candidato", candidatos: [] };

  const mejor = withPoints[0];
  const empatados = withPoints.filter((x) => x.p === mejor.p);
  // Varios con la misma puntuación: se PREGUNTA (nunca se borra de más).
  if (empatados.length > 1) {
    return { ok: false, motivo: "varios-candidatos", candidatos: empatados.slice(0, 6).map((x) => x.c) };
  }
  // Si hay otro muy cerca, también se pregunta.
  const segundo = withPoints[1];
  if (segundo && mejor.p - segundo.p < 15) {
    return { ok: false, motivo: "varios-candidatos", candidatos: [mejor.c, segundo.c] };
  }
  return { ok: true, candidato: mejor.c, puntuacion: mejor.p, candidatos: [mejor.c] };
}

/** El plan de un descarte: qué se va a borrar y si ya está confirmado. */
export type PlanDescarte = {
  /** El identificador del plan (para reconocer la respuesta). */
  id: string;
  /** El elemento elegido. */
  eleccion: ElementDescarte | null;
  /** `pendiente` (falta confirmar), `confirmado` (ya se puede borrar) o `cancelado`. */
  estado: "pendiente" | "confirmado" | "cancelado";
  /** Por qué se paró (si se paró). */
  motivo: ReasonDescarte | null;
  /** Los candidatos (cuando hay duda: se preguntan). */
  candidatos: ElementDescarte[];
  /** Lo que hay que decirle al autor para confirmar (una línea). */
  pregunta: string;
};

/** La pregunta de confirmación (una línea, diciendo qué se va a borrar). */
export function questionOfConfirmacion(choice: ElementDescarte): string {
  const where = choice.ruta ? ` (${choice.ruta})` : "";
  return `Voy a borrar «${choice.titulo}»${where}. ¿Me lo confirma?`;
}

/** Prepara el plan de descarte a partir de una resolución. */
export function prepareDescarte(resolution: ResolutionDescarte, id: string): PlanDescarte {
  if (!resolution.ok) {
    return {
      id,
      eleccion: null,
      estado: "pendiente",
      motivo: resolution.motivo,
      candidatos: resolution.candidatos,
      pregunta: resolution.motivo === "varios-candidatos"
        ? `Hay varios elementos parecidos: ${
          resolution.candidatos.map((c) => c.titulo).join(", ")
        }. ¿Cuál quiere que descarte?`
        : "No encuentro ese elemento. Diga el título o el identificador exacto.",
    };
  }
  const choice = resolution.candidato;
  return {
    id,
    eleccion: choice,
    estado: "pendiente",
    motivo: null,
    candidatos: resolution.candidatos,
    pregunta: questionOfConfirmacion(choice),
  };
}

/**
 * El autor CONFIRMA (o NO).
 *
 * Con `si === true`, el plan pasa a `confirmado` y se puede ejecutar. Con `si === false`, se cancela.
 */
export function confirmarDescarte(plan: PlanDescarte, si: boolean): PlanDescarte {
  if (si) return { ...plan, estado: "confirmado", motivo: null };
  return { ...plan, estado: "cancelado", motivo: "cancelado" };
}

/** Un mensaje del chat (para saber cuáles se borran). */
export type MessageChat = {
  /** El texto del mensaje. */
  texto: string;
  /** La dirección: `in` (lo escribió alguien) u `out` (lo escribió el bot). */
  dir?: "in" | "out";
  /** El id del mensaje en Telegram (para poder borrarlo). */
  msg_id?: number | null;
  /** El chat. */
  chat?: number | null;
  /** El tema. */
  hilo?: number | null;
  /** El id de quien lo escribió (para no borrar los del autor). */
  usuario_id?: number | null;
};

/**
 * Los mensajes que ANUNCIAN un elemento y que se pueden borrar.
 *
 * SOLO los del bot (`dir === "out"`): los mensajes del autor NO se borran nunca.
 */
export function messagesQueAnuncian(
  op: {
    mensajes: MessageChat[];
    slug?: string;
    pid?: string | null;
    titulo?: string;
    chatId?: number | null;
    idOwner?: number | null;
  },
): MessageChat[] {
  const nSlug = normaliza(op.slug ?? "");
  const nTitle = normaliza(op.titulo ?? "");
  const nPid = normaliza(op.pid ?? "");
  return (op.mensajes ?? []).filter((m) => {
    if (m.dir === "in") return false; // lo escribió alguien: no se toca
    if (op.idOwner != null && m.usuario_id != null && Number(m.usuario_id) === Number(op.idOwner)) return false;
    if (m.msg_id == null) return false; // sin id no se puede borrar
    if (op.chatId != null && m.chat != null && Number(m.chat) !== Number(op.chatId)) return false;
    const t = normaliza(m.texto);
    if (!t) return false;
    const hitSlug = nSlug.length > 6 && t.includes(nSlug);
    const hitPid = nPid.length > 4 && t.includes(nPid);
    const hitTitle = nTitle.length > 8 && t.includes(nTitle);
    return hitSlug || hitPid || hitTitle;
  });
}

/** La PRUEBA de un fichero o de una carpeta (ruta, tamaño y sha256). */
export type Huella = { ruta: string; tamano: number; sha256: string | null; ficheros?: string[] };

/** El sha256 de un fichero (se lee por bloques: un vídeo pesa decenas de MB). */
export function sha256Of(p: string): string | null {
  try {
    const h = crypto.createHash("sha256");
    const fd = fs.openSync(p, "r");
    try {
      const buf = Buffer.allocUnsafe(1024 * 1024);
      for (;;) {
        const n = fs.readSync(fd, buf, 0, buf.length, null);
        if (n <= 0) break;
        h.update(buf.subarray(0, n));
      }
    } finally {
      fs.closeSync(fd);
    }
    return h.digest("hex");
  } catch {
    return null;
  }
}

/** El tamaño de un fichero o de una carpeta (en bytes). */
export function size(p: string): number {
  try {
    const st = fs.statSync(p);
    if (st.isFile()) return st.size;
    let count = 0;
    for (const d of fs.readdirSync(p, { withFileTypes: true })) count += size(path.join(p, d.name));
    return count;
  } catch {
    return 0;
  }
}

/** La huella de una carpeta: sus ficheros con su tamaño y su sha256 (la prueba de lo que se borró). */
export function fingerprintOfFolder(dir: string): Huella {
  const ficheros: string[] = [];
  const recorre = (d: string) => {
    let inputs: fs.Dirent[] = [];
    try {
      inputs = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of inputs) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) recorre(p);
      else if (e.isFile()) ficheros.push(p);
    }
  };
  try {
    if (fs.statSync(dir).isDirectory()) recorre(dir);
    else ficheros.push(dir);
  } catch {
    return { ruta: dir, tamano: 0, sha256: null, ficheros: [] };
  }
  ficheros.sort();
  return { ruta: dir, tamano: size(dir), sha256: sha256Of(dir), ficheros };
}
