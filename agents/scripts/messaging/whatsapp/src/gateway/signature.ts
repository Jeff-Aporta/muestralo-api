/**
 * Firma de los webhooks de Meta: `X-Hub-Signature-256: sha256=<hex>` = HMAC-SHA256 del cuerpo CRUDO con el App
 * Secret. Se compara con `crypto.subtle.verify` (tiempo constante) y la llave se importa una sola vez. Meta firma el
 * cuerpo con los caracteres no ASCII escapados (`á`): si el crudo trae UTF-8 literal, se prueba también escapado
 * (práctica de whatsapp-api-js).
 */

const keys = new Map<string, CryptoKey>();

/** Llave HMAC del App Secret (cacheada). */
async function keyOf(secret: string): Promise<CryptoKey> {
  const previa = keys.get(secret);
  if (previa) return previa;
  const llave = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  keys.set(secret, llave);
  return llave;
}

/** Hex → bytes (null si no es hex válido de 64 caracteres). */
function bytesOfHex(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[0-9a-f]{64}$/i.test(hex)) return null;
  const out = new Uint8Array(new ArrayBuffer(32));
  for (let i = 0; i < 32; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Escapa a `\uXXXX` todo lo que no es ASCII (como lo serializa Meta antes de firmar). */
export function escaparUnicode(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const n = text.charCodeAt(i);
    out += n > 127 ? `\\u${n.toString(16).padStart(4, "0")}` : text[i];
  }
  return out;
}

/** ¿La cabecera firma este cuerpo con este secreto? Sin secreto o sin cabecera: false (nunca se acepta sin firma). */
export async function signatureValida(body: string, header: string | null, secret: string): Promise<boolean> {
  if (!secret || !header?.startsWith("sha256=")) return false;
  const signature = bytesOfHex(header.slice(7));
  if (!signature) return false;
  const llave = await keyOf(secret);
  const data = new TextEncoder().encode(body);
  if (await crypto.subtle.verify("HMAC", llave, signature, data)) return true;
  const escapado = escaparUnicode(body);
  if (escapado === body) return false;
  return await crypto.subtle.verify("HMAC", llave, signature, new TextEncoder().encode(escapado));
}

/** Firma un cuerpo (para pruebas y para simular a Meta). */
export async function sign(body: string, secret: string): Promise<string> {
  const signature = await crypto.subtle.sign("HMAC", await keyOf(secret), new TextEncoder().encode(body));
  return `sha256=${[...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}
