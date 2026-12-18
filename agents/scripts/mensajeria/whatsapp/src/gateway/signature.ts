/**
 * Firma de los webhooks de Meta: `X-Hub-Signature-256: sha256=<hex>` = HMAC-SHA256 del cuerpo CRUDO con el App
 * Secret. Se compara con `crypto.subtle.verify` (tiempo constante) y la llave se importa una sola vez. Meta firma el
 * cuerpo con los caracteres no ASCII escapados (`á`): si el crudo trae UTF-8 literal, se prueba también escapado
 * (práctica de whatsapp-api-js).
 */

const llaves = new Map<string, CryptoKey>();

/** Llave HMAC del App Secret (cacheada). */
async function llaveDe(secreto: string): Promise<CryptoKey> {
  const previa = llaves.get(secreto);
  if (previa) return previa;
  const llave = await crypto.subtle.importKey("raw", new TextEncoder().encode(secreto), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  llaves.set(secreto, llave);
  return llave;
}

/** Hex → bytes (null si no es hex válido de 64 caracteres). */
function bytesDeHex(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[0-9a-f]{64}$/i.test(hex)) return null;
  const out = new Uint8Array(new ArrayBuffer(32));
  for (let i = 0; i < 32; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Escapa a `\uXXXX` todo lo que no es ASCII (como lo serializa Meta antes de firmar). */
export function escaparUnicode(texto: string): string {
  let out = "";
  for (let i = 0; i < texto.length; i++) {
    const n = texto.charCodeAt(i);
    out += n > 127 ? `\\u${n.toString(16).padStart(4, "0")}` : texto[i];
  }
  return out;
}

/** ¿La cabecera firma este cuerpo con este secreto? Sin secreto o sin cabecera: false (nunca se acepta sin firma). */
export async function firmaValida(cuerpo: string, cabecera: string | null, secreto: string): Promise<boolean> {
  if (!secreto || !cabecera?.startsWith("sha256=")) return false;
  const firma = bytesDeHex(cabecera.slice(7));
  if (!firma) return false;
  const llave = await llaveDe(secreto);
  const datos = new TextEncoder().encode(cuerpo);
  if (await crypto.subtle.verify("HMAC", llave, firma, datos)) return true;
  const escapado = escaparUnicode(cuerpo);
  if (escapado === cuerpo) return false;
  return await crypto.subtle.verify("HMAC", llave, firma, new TextEncoder().encode(escapado));
}

/** Firma un cuerpo (para pruebas y para simular a Meta). */
export async function firmar(cuerpo: string, secreto: string): Promise<string> {
  const firma = await crypto.subtle.sign("HMAC", await llaveDe(secreto), new TextEncoder().encode(cuerpo));
  return `sha256=${[...new Uint8Array(firma)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}
