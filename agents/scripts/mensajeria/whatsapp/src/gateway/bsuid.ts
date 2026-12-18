/**
 * BSUID (Business-Scoped User ID) de Meta.
 *
 * Cuando un usuario de WhatsApp adopta un username y su teléfono no está disponible, el webhook NO trae
 * `messages[].from` ni `contacts[].wa_id`: trae `user_id` (en el contacto) y `from_user_id` (en el mensaje), que
 * son el BSUID (`CO.2067729293934085`). Meta deja responder a esos usuarios mandando el BSUID como `recipient`.
 *
 * Sin esto, el gateway guardaba el evento crudo pero se comía el mensaje: el tercero escribía "hola" y el bot
 * callaba (la ingesta de DER salta los mensajes sin `from`).
 * Docs: https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids
 */

/** Un BSUID: dos letras de país, punto y hasta 128 alfanuméricos (los "parent" llevan `.ENT` en el medio). */
const RE_BSUID = /^[A-Z]{2}(\.ENT)?\.[A-Za-z0-9]{1,128}$/;

/** ¿Es un BSUID? (un teléfono nunca lo es: no lleva punto). */
export function esBsuid(valor: string | null | undefined): boolean {
  return typeof valor === "string" && RE_BSUID.test(valor);
}

/** El BSUID de un mensaje entrante: `from_user_id`, o el `user_id` del contacto del mismo evento. */
export function bsuidDe(mensaje: Record<string, unknown>, contactos: Record<string, unknown>[]): string | null {
  const propio = mensaje?.["from_user_id"];
  if (typeof propio === "string" && propio) return propio;
  const delContacto = contactos.find((c) => typeof c?.["user_id"] === "string" && c["user_id"])?.["user_id"];
  return typeof delContacto === "string" && delContacto ? delContacto : null;
}

/**
 * Normaliza el webhook de Meta antes de guardarlo: a los mensajes sin `from` (usuarios con username) les pone el
 * BSUID como `from` y el contacto como `wa_id`, para que la ingesta los guarde y el bot pueda responderles.
 * Los mensajes que ya traen teléfono no se tocan. Devuelve el payload normalizado y cuántos se arreglaron.
 */
export function normalizarPayload(payload: unknown): { payload: unknown; bsuid: number } {
  const raiz = payload as { entry?: unknown[] } | null;
  if (!raiz || !Array.isArray(raiz.entry)) return { payload, bsuid: 0 };
  let arreglados = 0;
  const entry = raiz.entry.map((e) => {
    const cambios = Array.isArray((e as { changes?: unknown[] })?.changes) ? (e as { changes: unknown[] }).changes : [];
    const nuevosCambios = cambios.map((c) => {
      const valor = ((c as { value?: Record<string, unknown> })?.value ?? {}) as Record<string, unknown>;
      const mensajes = Array.isArray(valor["messages"]) ? (valor["messages"] as Record<string, unknown>[]) : [];
      if (!mensajes.length) return c;
      const contactos = Array.isArray(valor["contacts"]) ? (valor["contacts"] as Record<string, unknown>[]) : [];
      let hubo = false;
      const nuevos = mensajes.map((m) => {
        if (!m || typeof m !== "object") return m;
        if (m["from"]) return m;
        const bsuid = bsuidDe(m, contactos);
        if (!esBsuid(bsuid)) return m;
        hubo = true;
        arreglados++;
        return { ...m, from: bsuid };
      });
      if (!hubo) return c;
      const contactosConWaId = contactos.map((ct) => (ct?.["wa_id"] ? ct : { ...ct, wa_id: ct?.["user_id"] }));
      return { ...(c as Record<string, unknown>), value: { ...valor, contacts: contactosConWaId, messages: nuevos } };
    });
    return { ...(e as Record<string, unknown>), changes: nuevosCambios };
  });
  return { payload: { ...raiz, entry }, bsuid: arreglados };
}

/** El destinatario de un envío: un BSUID tal cual, un teléfono solo con dígitos. */
export function destinatario(valor: unknown): string {
  const texto = String(valor ?? "").trim();
  if (esBsuid(texto)) return texto;
  return texto.replace(/\D/g, "");
}
