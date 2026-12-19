/**
 * MANDAR UN FICHERO A UN TEMA (o a un chat) Y LLEVAR EL LEDGER.
 *
 * QUÉ ES: la forma general de mandar un vídeo (o un documento) a un hilo de Telegram: se recorta si
 * pesa demasiado, se manda al tema que toca y se apunta en el ledger de enviados para no repetirlo allí.
 *
 * POR QUÉ EL LEDGER: el mismo vídeo puede mandarse a varios sitios (el grupo, el privado) pero NO dos
 * veces al mismo. El ledger guarda, por cada envío, la clave del destino (`chat:tema`) y las huellas
 * del contenido, así el bot sabe qué ya salió.
 *
 * LO GENERAL Y LO DE CADA APP: aquí está el envío, el límite de tamaño y el ledger. QUÉ vídeo se
 * manda, de dónde sale y qué se hace con él en la app: eso lo dice el despliegue, no este módulo.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ClienteTelegram, Destino } from "./telegram-api.ts";

/** Una entrada del ledger de enviados. */
export type InputLedger = {
  /** La clave del destino: `chat:tema` (0 = sin tema). */
  destino: string;
  /** El identificador del contenido (el slug o el pid de la pieza). */
  clave: string;
  /** El título con el que se mandó. */
  titulo?: string;
  /** La huella del contenido (para saber si es el mismo vídeo). */
  huella?: string | null;
  /** Cuando se mandó. */
  ts: string;
  /** El id del mensaje en Telegram (la prueba del envío). */
  msg_id?: number | null;
};

/** La clave de un destino (chat + tema). */
export function keyDestino(destino: Destino): string {
  return `${destino.chat}:${Number(destino.thread ?? 0) || 0}`;
}

/** Normaliza un nombre para reconocerlo venga como venga (sin acentos, sin extensión). */
export function slug(s: string): string {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/^\d+__/, "")
    .replace(/^\d{10,}-\d+-/, "")
    .replace(/\.(mp4|enviado|mov)$/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** La huella del contenido de un fichero (sha1 truncado: dos copias del mismo vídeo la tienen igual). */
export function huellaFile(file: string): string | null {
  try {
    return crypto.createHash("sha1").update(fs.readFileSync(file)).digest("hex").slice(0, 16);
  } catch {
    return null;
  }
}

/** El ledger entero: destino → claves enviadas. */
export function readLedger(routeLedger: string): InputLedger[] {
  const out: InputLedger[] = [];
  try {
    for (const line of fs.readFileSync(routeLedger, "utf8").split(/\r?\n/).filter(Boolean)) {
      try {
        out.push(JSON.parse(line) as InputLedger);
      } catch {
        continue;
      }
    }
  } catch {
    return [];
  }
  return out;
}

/** Añade una entrada al ledger (una línea JSON). */
export function anotarEnLedger(routeLedger: string, input: InputLedger): void {
  try {
    fs.mkdirSync(path.dirname(routeLedger), { recursive: true });
    fs.appendFileSync(routeLedger, JSON.stringify(input) + "\n", "utf8");
  } catch {
    // El ledger es una ayuda: si no se puede escribir, el envío YA está hecho y no se pierde nada.
  }
}

/** Si un contenido ya se mandó a un destino (no se repite allí). */
export function yaSentEn(routeLedger: string, destino: Destino, keys: string[]): boolean {
  const key = keyDestino(destino);
  return readLedger(routeLedger).some((e) =>
    e.destino === key && keys.some((c) => c && (e.clave === c || (e.huella && e.huella === c)))
  );
}

/** Lo que se manda: el fichero, su título y el pie de foto. */
export type Dispatch = {
  /** La ruta del fichero. */
  archivo: string;
  /** El chat. */
  chat: number;
  /** El tema (0 = el chat privado o el tema general). */
  tema?: number | null;
  /** El título (si no, sale del nombre del fichero). */
  titulo?: string | null;
  /** La nota que se añade al pie de foto. */
  nota?: string | null;
  /** La clave del contenido en el ledger (el slug o el pid). */
  clave?: string | null;
};

/** El resultado de mandar un fichero. */
export type DispatchResult = {
  /** Si se mandó. */
  enviado: boolean;
  /** El id del mensaje (la prueba). */
  msg_id: number | null;
  /** El destino (`chat:tema`). */
  destino: string;
  /** La clave que se apuntó en el ledger. */
  clave: string;
  /** Por qué no se mandó (si no se mandó). */
  motivo?: string;
};

/**
 * Manda un fichero a un destino y lo apunta en el ledger.
 *
 * `recortar` es opcional: si el fichero pasa del límite de Telegram, se recorta antes (lo hace el
 * despliegue; aquí solo se llama). Si no hay recorte y el fichero es demasiado grande, NO se manda y se
 * dice por qué (no se manda a medias).
 */
export async function mandarA(
  cliente: ClienteTelegram,
  dispatch: Dispatch,
  op: { ledger?: string; maxBytes?: number; recortar?: (file: string, maxBytes: number) => Promise<string | null> } =
    {},
): Promise<DispatchResult> {
  const destino: Destino = { chat: dispatch.chat, thread: dispatch.tema ? Number(dispatch.tema) : 0 };
  const keyDest = keyDestino(destino);
  const key = dispatch.clave || slug(path.basename(dispatch.archivo));
  const maxBytes = op.maxBytes ?? 49 * 1024 * 1024;

  let st: fs.Stats;
  try {
    st = fs.statSync(dispatch.archivo);
  } catch {
    return { enviado: false, msg_id: null, destino: keyDest, clave: key, motivo: "no se encuentra el fichero" };
  }

  if (op.ledger && yaSentEn(op.ledger, destino, [key])) {
    return { enviado: false, msg_id: null, destino: keyDest, clave: key, motivo: "ya se mandó a ese destino" };
  }

  let route = dispatch.archivo;
  if (st.size > maxBytes) {
    if (!op.recortar) {
      return {
        enviado: false,
        msg_id: null,
        destino: keyDest,
        clave: key,
        motivo: `el fichero pesa ${Math.round(st.size / 1024 / 1024)} MB y el límite es ${
          Math.round(maxBytes / 1024 / 1024)
        } MB`,
      };
    }
    const recortado = await op.recortar(dispatch.archivo, maxBytes);
    if (!recortado) {
      return { enviado: false, msg_id: null, destino: keyDest, clave: key, motivo: "no se pudo recortar el fichero" };
    }
    route = recortado;
  }

  const title = dispatch.titulo || path.basename(dispatch.archivo).replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
  const pie = [`🎬 ${title}`, dispatch.nota ? `⭐ Interés para la audiencia: ${dispatch.nota}/10` : ""]
    .filter(Boolean)
    .join("\n")
    .slice(0, 1000);

  const data = fs.readFileSync(route);
  // Se copia a un Uint8Array con buffer propio: el motor de Blob no acepta un ArrayBuffer compartilhable.
  const bytes = new Uint8Array(data.byteLength);
  bytes.set(data);
  const tipo = route.endsWith(".mp4")
    ? "video/mp4"
    : route.endsWith(".mov")
    ? "video/quicktime"
    : "application/octet-stream";
  const response = await cliente.sendFichero(destino, { nombre: path.basename(route), tipo, datos: bytes }, {
    caption: pie,
    supports_streaming: tipo.startsWith("video/"),
  });
  const msgId = Number((response as { message_id?: number })?.message_id ?? 0) || null;

  if (op.ledger) {
    anotarEnLedger(op.ledger, {
      destino: keyDest,
      clave: key,
      titulo: title,
      huella: huellaFile(dispatch.archivo),
      ts: new Date().toISOString(),
      ...(msgId ? { msg_id: msgId } : {}),
    });
  }
  return { enviado: true, msg_id: msgId, destino: keyDest, clave: key };
}
