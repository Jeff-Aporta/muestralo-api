/**
 * `utils/mod.ts`: la casa de los **plugins DER transversales** de Muéstralo.
 *
 * QUÉ es: los plugins de DER que usan **más de una** app y son **igual en todas** (el canal de WhatsApp, y lo que
 * venga). Cada plugin declara su definición (tipos + JSON) y expone sus controllers.
 *
 * DÓNDE vive: en la carpeta `utils/` de `Jeff-Aporta/muestralo-api` (repo **público**, para que lo consuman sin
 * fricción tanto las apps privadas como las públicas). Antes era el repo `Jeff-Aporta/muestralo-api-utils`, que queda
 * archivado: su contenido vive aquí.
 *
 * CÓMO se consume: por CDN con el **SHA quemado** (nunca `latest`) de `muestralo-api`, o por ruta relativa dentro de
 * la propia base. Ver el `README.md` de esta carpeta.
 *
 * Lo que NO entra aquí: la lógica de negocio de una app concreta (eso va en su API privada, `root/extension.ts`).
 */
export * from "./plugins/whatsapp/index.ts";
export { createWhatsapp } from "./plugins/whatsapp/server.ts";
export * from "./plugins/clients/index.ts";
export { clientsServer, createClients } from "./plugins/clients/server.ts";
export type { EntityJson, PluginJson } from "./plugins/schemas.ts";
export * from "./plugins/admin-agents-view/schemas.ts";
export {
  ACTION_ADMIN_AGENTS,
  contextAdminAgents,
  fuenteHttp,
  readAdmin,
  mountAdminAgents,
  TEMPLATE_ADMIN_AGENTS,
  policyAdminAgents,
  policiesAdminAgents,
  adminAgentsRequirement,
  routeAdminJson,
  varsAdminAgents,
  VIEW_ADMIN_AGENTS,
  viewAdminAgents,
} from "./plugins/admin-agents-view/server.ts";

// ------------------------------------------------------------------------------------- los alias @deprecated (migración de idioma, 11-dic-2026)
//
// Los nombres en español que tenía la superficie pública siguen funcionando: el 11-dic-2026 los
// nombres pasaron a inglés y estos alias dejan el nombre viejo. Se retiran en la Ola 6 (limpieza de
// alias), con aviso al autor. En código nuevo, usa el nombre en inglés.

/** @deprecated Renombrado a `createWhatsapp` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { createWhatsapp as crearWhatsapp } from "./plugins/whatsapp/server.ts";
/** @deprecated Renombrado a `createClients` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { createClients as crearClientes } from "./plugins/clients/server.ts";
/** @deprecated Renombrado a `clientsServer` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { clientsServer as clientesServer } from "./plugins/clients/server.ts";
/** @deprecated Renombrado a `EntityJson` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { EntityJson as EntidadJson } from "./plugins/schemas.ts";
/** @deprecated Renombrado a `ACTION_ADMIN_AGENTS` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { ACTION_ADMIN_AGENTS as ACCION_ADMIN_AGENTES } from "./plugins/admin-agents-view/server.ts";
/** @deprecated Renombrado a `contextAdminAgents` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { contextAdminAgents as contextoAdminAgentes } from "./plugins/admin-agents-view/server.ts";
/** @deprecated Renombrado a `readAdmin` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { readAdmin as leerAdmin } from "./plugins/admin-agents-view/server.ts";
/** @deprecated Renombrado a `mountAdminAgents` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { mountAdminAgents as montarAdminAgentes } from "./plugins/admin-agents-view/server.ts";
/** @deprecated Renombrado a `TEMPLATE_ADMIN_AGENTS` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { TEMPLATE_ADMIN_AGENTS as PLANTILLA_ADMIN_AGENTES } from "./plugins/admin-agents-view/server.ts";
/** @deprecated Renombrado a `policyAdminAgents` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { policyAdminAgents as politicaAdminAgentes } from "./plugins/admin-agents-view/server.ts";
/** @deprecated Renombrado a `policiesAdminAgents` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { policiesAdminAgents as politicasAdminAgentes } from "./plugins/admin-agents-view/server.ts";
/** @deprecated Renombrado a `adminAgentsRequirement` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { adminAgentsRequirement as requisitoAdminAgentes } from "./plugins/admin-agents-view/server.ts";
/** @deprecated Renombrado a `routeAdminJson` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { routeAdminJson as rutaAdminJson } from "./plugins/admin-agents-view/server.ts";
/** @deprecated Renombrado a `varsAdminAgents` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { varsAdminAgents as varsAdminAgentes } from "./plugins/admin-agents-view/server.ts";
/** @deprecated Renombrado a `VIEW_ADMIN_AGENTS` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { VIEW_ADMIN_AGENTS as VISTA_ADMIN_AGENTES } from "./plugins/admin-agents-view/server.ts";
/** @deprecated Renombrado a `viewAdminAgents` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { viewAdminAgents as vistaAdminAgentes } from "./plugins/admin-agents-view/server.ts";

// ---- los alias @deprecated de la segunda ola (11-dic-2026)

/** @deprecated Renombrado a `WhatsappVerbs` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { WhatsappVerbs as VerbosWhatsapp } from "./plugins/whatsapp/schemas.ts";
/** @deprecated Renombrado a `WaConversation` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { WaConversation as WaConversacion } from "./plugins/whatsapp/schemas.ts";
/** @deprecated Renombrado a `ZWaConversationRow` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ZWaConversationRow as ZWaConversacionRow } from "./plugins/whatsapp/schemas.ts";
/** @deprecated Renombrado a `ZWaAssignment` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ZWaAssignment as ZWaAsignacion } from "./plugins/whatsapp/schemas.ts";
/** @deprecated Renombrado a `WaAssignmentInput` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { WaAssignmentInput as WaAsignacionInput } from "./plugins/whatsapp/schemas.ts";
/** @deprecated Renombrado a `ZWaIncomingResult` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ZWaIncomingResult as ZWaIncomingResultado } from "./plugins/whatsapp/schemas.ts";
/** @deprecated Renombrado a `WINDOW_HOURS` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { WINDOW_HOURS as WINDOW_HORAS } from "./plugins/whatsapp/schemas.ts";
/** @deprecated Renombrado a `ConversationsQuery` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ConversationsQuery as QueryConversaciones } from "./plugins/whatsapp/schemas.ts";
