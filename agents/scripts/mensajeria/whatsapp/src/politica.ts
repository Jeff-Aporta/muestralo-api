/**
 * POLÍTICA DE CANALES: **WhatsApp es asistencia a clientes; Telegram es soporte y mantenimiento.**
 *
 * Las apps de WhatsApp NUNCA programan, NUNCA modifican el sistema y NUNCA cambian la lógica de negocio.
 * Atienden a quien escribe: orientan, resuelven dudas y capturan el dato que falta.
 *
 * El TEXTO de la política no está aquí: se lee de `agents/assistant-cli/assistant-wpp.md` (secciones «Política del
 * canal» y «Derivación al soporte»), que es donde lo escribe quien manda. Aquí solo se compone el prompt.
 *
 * La regla vive en tres capas, para que no se salte por descuido:
 *   1. el prompt del bot (este módulo, alimentado por el `.md`);
 *   2. un guard determinista (`esSolicitudDeDesarrollo`) que corta la petición ANTES del modelo;
 *   3. la regla global de la sesión (`~/.dsh/AGENTS.md`).
 */
import { cargarPersonalidad, RESERVAS } from "./personalidad.ts";

const P = cargarPersonalidad();

/** El texto que se le inyecta al modelo para que aplique la política. */
export const POLITICA_CANAL = P.seccion("Política del canal", RESERVAS.politica, true);

/** La respuesta exacta cuando por este canal se pide un cambio al sistema. */
export const RESPUESTA_DE_DERIVACION = P.seccion(
  "Derivación al soporte",
  "Eso no lo cambio yo desde este canal: por WhatsApp te ayudo con la consulta del negocio. " +
    "Los cambios al sistema se piden por Telegram, el canal de soporte.",
  true,
);
