/**
 * BSUID (Business-Scoped User ID) de Meta.
 *
 * Cuando un usuario de WhatsApp adopta un username y su teléfono no está disponible, el webhook NO trae
 * `messages[].from` ni `contacts[].wa_id`: trae `user_id` (en el contacto) y `from_user_id` (en el mensaje), que
 * son el BSUID (`CO.2067729293934085`). Meta deja responder a esos usuarios mandando el BSUID como `recipient`.
 *
 * Sin esto, el gateway guardaba el evento crudo pero se comía el mensaje: el tercero escribía "hola" y el bot
 * callaba (la ingesta de DER salta los mensajes sin `from`). Leer el webhook y ponerles el BSUID como `from` es del
 * traductor (`normalizarWebhook`); aquí solo queda saber qué es un BSUID y a quién se le manda.
 * Docs: https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids
 */

/** Un BSUID: dos letras de país, punto y hasta 128 alfanuméricos (los "parent" llevan `.ENT` en el medio). */
const RE_BSUID = /^[A-Z]{2}(\.ENT)?\.[A-Za-z0-9]{1,128}$/;

/** ¿Es un BSUID? (un teléfono nunca lo es: no lleva punto). */
export function esBsuid(value: string | null | undefined): boolean {
  return typeof value === "string" && RE_BSUID.test(value);
}

/** El destinatario de un envío: un BSUID tal cual, un teléfono solo con dígitos. */
export function destinatario(value: unknown): string {
  const text = String(value ?? "").trim();
  if (esBsuid(text)) return text;
  return text.replace(/\D/g, "");
}
