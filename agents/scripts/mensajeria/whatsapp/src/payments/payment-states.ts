/**
 * LOS ESTADOS DE PAGO: los de la pasarela (Wompi, en inglés) y los del plugin DER (en español).
 *
 * POR QUÉ UN ARCHIVO PROPIO: el enrutador y el seguimiento necesitan las MISMAS reglas y no pueden
 * importarse entre sí (el seguimiento no puede importar el enrutador, que lo usa, sin crear un ciclo).
 * Aquí vive la traducción UNA SOLA VEZ: el resto del bot solo pregunta (nunca vuelve a escribir el mapa).
 */

/** Los estados de la pasarela (Wompi, en inglés) con su equivalente del plugin DER (en español). */
export const ESTADOS_WOMPI: Record<string, string> = {
  PENDING: "pendiente",
  APPROVED: "aprobado",
  DECLINED: "rechazado",
  VOIDED: "anulado",
  ERROR: "con error",
  EXPIRED: "vencido",
};

/** Los estados de pago en los que el cobro ya no cambia (en español del plugin DER). */
export const ESTADOS_FINALES_PAGO = ["aprobado", "rechazado", "anulado", "con error", "vencido"];

/**
 * Normaliza un estado de pago para COMPARARLO (no para guardarlo).
 *
 * POR QUÉ: la pasarela (Wompi) dice «APPROVED» y el CRM/bot guarda «aprobado»:
 * si se comparan tal cual, el bot cree que el pago cambió y avisa otra vez
 * (o no avisa nunca). Con la normalización, «aprobado» y «APPROVED» son
 * el mismo estado.
 *
 * La normalización:
 * 1. Quita los espacios y pasa a mayúsculas (para buscarlo en el mapa).
 * 2. Si es un estado conocido de Wompi (en inglés), lo traduce al español del plugin DER.
 * 3. Si no, lo deja en minúsculas (los estados del CRM ya vienen en español).
 */
export const normalizaEstado = (estado: unknown): string => {
  const clave = String(estado ?? "").trim().toUpperCase();
  return ESTADOS_WOMPI[clave] ?? clave.toLowerCase();
};

/** ¿Son el mismo estado de pago (sin mirar mayúsculas/minúsculas ni idioma)? */
export const mismoPago = (a: unknown, b: unknown): boolean => normalizaEstado(a) === normalizaEstado(b);

/** ¿El pago ya no cambia (estado final)? */
export const esPagoFinal = (estado: unknown): boolean => ESTADOS_FINALES_PAGO.includes(normalizaEstado(estado));
