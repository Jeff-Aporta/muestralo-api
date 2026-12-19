/**
 * declared.ts (invariants) — lo que DECLARA el ensamblado: los plugins que monta y las entidades (su tabla y sus
 * columnas) que el API espera que existan en la base desplegada.
 *
 * Esto es el «código»: se lee de las DEFINICIONES de los plugins (las mismas que monta el init, en
 * `src/plugins.ts`), sin arrancar el API y sin tocar la base. La base desplegada se compara después con esto:
 * lo que falta es deriva (el código es más nuevo que la base).
 */
import { pluginEntity } from "@Jeff-Aporta/DER/src/02-controllers/plugin.ts";
import type { ServerPluginDef } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import {
  archivosServer,
  erroresServer,
  identityServer,
  mensajesServer,
  notificacionesServer,
  permisosServer,
  rolesServer,
  tksServer,
  urlServer,
} from "@Jeff-Aporta/DER/src/03-plugins/index.ts";
import { clientsServer } from "../../utils/plugins/clients/server.ts";
import { whatsappServer } from "../../utils/plugins/whatsapp/server.ts";
import { BASE_PLUGIN_NAMES } from "../plugins.ts";
import type { DeclaredAssembly, DeclaredEntity, DeclaredPlugin } from "./schemas.ts";

/** Los plugins genéricos de la base (los mismos que monta el init: `src/plugins.ts`). */
const BASE_DEFS: readonly ServerPluginDef[] = [
  identityServer,
  permisosServer,
  tksServer,
  mensajesServer,
  archivosServer,
  notificacionesServer,
  urlServer,
  erroresServer,
  rolesServer,
];

/** Los transversales que la base sabe montar (por su clave: los de `utils/`). */
const TRANSVERSAL_DEFS: Record<string, ServerPluginDef> = {
  whatsapp: whatsappServer,
  clientes: clientsServer,
};

/** Las entidades de una definición de plugin: su tabla y sus columnas (las que no son virtuales). */
function entitiesOf(def: ServerPluginDef): DeclaredEntity[] {
  const out: DeclaredEntity[] = [];
  for (const [key, entity] of Object.entries(def.entities ?? {})) {
    const built = pluginEntity(def.name, key, entity);
    const columnas = Object.entries(built.meta.columns)
      .filter(([, columna]) => !columna.virtual)
      .map(([nombre]) => nombre);
    out.push({ tabla: built.table, columnas });
  }
  return out;
}

/**
 * Las entidades que declara el ensamblado: la tabla y las columnas que el API espera que existan en la base.
 *
 * Los plugins de la app ya vienen montados: de ellos se leen sus controllers (la tabla y las columnas reales que
 * el código usa).
 */
export function declaredEntities(assembly: DeclaredAssembly = {}): DeclaredEntity[] {
  const out: DeclaredEntity[] = [];
  for (const def of BASE_DEFS) out.push(...entitiesOf(def));
  for (const clave of assembly.transversales ?? []) {
    const def = TRANSVERSAL_DEFS[clave];
    if (!def) continue;
    out.push(...entitiesOf(def));
  }
  for (const plugin of assembly.pluginsApp ?? []) {
    for (const controller of Object.values(plugin.controllers ?? {})) {
      const entity = controller.entity;
      if (!entity) continue;
      const columnas = Object.entries(entity.meta.columns)
        .filter(([, columna]) => !columna.virtual)
        .map(([nombre]) => nombre);
      out.push({ tabla: entity.table, columnas });
    }
  }
  return out;
}

/**
 * Los plugins que declara el ensamblado: los genéricos de la base, los transversales que pide la app y los plugins
 * de la app.
 */
export function declaredPlugins(assembly: DeclaredAssembly = {}): DeclaredPlugin[] {
  const out: DeclaredPlugin[] = BASE_PLUGIN_NAMES.map((clave) => ({ clave }));
  for (const clave of assembly.transversales ?? []) out.push({ clave });
  for (const plugin of assembly.pluginsApp ?? []) out.push({ clave: plugin.name });
  return out;
}
