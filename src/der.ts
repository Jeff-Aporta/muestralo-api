/**
 * der.ts — LA LÓGICA DE DER.
 *
 * Aquí está todo lo que DER hace en la base, y nada más:
 *
 * 1. **El acceso a la base de datos**: se abre (o se crea) la base de la app (`root/db/app.sqlite`).
 * 2. **Los controllers del servidor**: listar, consultar, crear, modificar y eliminar (y relacionar: las relaciones
 *    que la entidad declara). Son los controllers de DER: la app no habla SQL, habla con estos controllers.
 * 3. **Las semillas**: las tablas del DER y la semilla de la app (idempotente: se puede correr mil veces).
 * 4. **El catálogo del sistema**: qué sistemas hay, qué tablas traen, cómo se relacionan y qué acciones exponen.
 *    Esto es lo que antes se leía a mano (o con scripts sueltos) para saber qué se puede pedir al API.
 *
 * La FORMA (los tipos y el JSON de esquema) está en `src/schemas.ts`: aquí solo hay lógica.
 */

import { ServerController } from "@Jeff-Aporta/DER/src/02-controllers/server/controller.ts";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import type { Database } from "@Jeff-Aporta/DER/src/02-controllers/server/database.ts";
import type { Entity } from "@Jeff-Aporta/DER/src/01-objects/entity.ts";
import type { Pojo } from "@Jeff-Aporta/DER/src/01-objects/pojo.ts";
import type { ClientPlugin, PluginDef } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import type { ServerPlugin, ServerPluginDef } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import type {
  ActionDer,
  FieldDer,
  CatalogDer,
  Definitions,
  ExtensionApp,
  RelationDer,
  SystemDeclared,
  SystemDer,
  TableDer,
} from "./schemas.ts";
import { SYSTEMS_BASE, ZCatalogDer } from "./schemas.ts";
import { seedPermissions } from "./seed.ts";

/**
 * El JSON TRANSVERSAL de la base: el plugin `sistema`, el del catálogo. No tiene tablas propias (la base de datos
 * no se expone): solo rutas irregulares de lectura, con su Zod de respuesta en `schemas.ts` y sus `ops` de cliente.
 *
 * ```ts
 * const sistema = createClient(sistemaPlugin, { baseUrl: "/api", headers: auth.headers });
 * const { tablas } = await sistema.tablas();
 * ```
 */
export const systemPlugin: PluginDef = {
  name: "sistema",
  irregularPaths: {
    catalogo: {
      method: "GET",
      path: "catalogo",
      prefix: "none",
      security: "protected",
      returns: "json",
      ops: {
        /** `GET catalogo`: el catálogo completo (sistemas, tablas, relaciones y acciones). */
        catalogo(this: ClientPlugin): Promise<CatalogDer> {
          return this.call<CatalogDer>("catalogo");
        },
      },
    },
    sistemas: {
      method: "GET",
      path: "catalogo/sistemas",
      prefix: "none",
      security: "protected",
      returns: "json",
      ops: {
        /** `GET catalogo/sistemas`: los sistemas (plugins) montados. */
        sistemas(this: ClientPlugin): Promise<Pick<CatalogDer, "sistemas">> {
          return this.call<Pick<CatalogDer, "sistemas">>("sistemas");
        },
      },
    },
    tablas: {
      method: "GET",
      path: "catalogo/tablas",
      prefix: "none",
      security: "protected",
      returns: "json",
      ops: {
        /** `GET catalogo/tablas`: las tablas con sus campos, relaciones y acciones. */
        tablas(this: ClientPlugin): Promise<Pick<CatalogDer, "tablas">> {
          return this.call<Pick<CatalogDer, "tablas">>("tablas");
        },
      },
    },
    relaciones: {
      method: "GET",
      path: "catalogo/relaciones",
      prefix: "none",
      security: "protected",
      returns: "json",
      ops: {
        /** `GET catalogo/relaciones`: las relaciones entre las tablas. */
        relaciones(this: ClientPlugin): Promise<Pick<CatalogDer, "relaciones">> {
          return this.call<Pick<CatalogDer, "relaciones">>("relaciones");
        },
      },
    },
    acciones: {
      method: "GET",
      path: "catalogo/acciones",
      prefix: "none",
      security: "protected",
      returns: "json",
      ops: {
        /** `GET catalogo/acciones`: las acciones que el sistema expone. */
        acciones(this: ClientPlugin): Promise<Pick<CatalogDer, "acciones">> {
          return this.call<Pick<CatalogDer, "acciones">>("acciones");
        },
      },
    },
  },
};

/** Valida que algo es un catálogo (el contrato de `sistemaPlugin`): lanza si la forma no es la del Zod. */
export function validateCatalog(valor: unknown): CatalogDer {
  return ZCatalogDer.parse(valor);
}

/** La base de datos de la app (SQLite, en la ruta que le pasan). */
export function openDatabase(route: string): Database {
  return sqliteDatabase(route);
}

/**
 * Los controllers del servidor de las entidades de la app.
 *
 * Cada controller sabe listar, consultar, crear, modificar y eliminar (y resolver las relaciones que la entidad
 * declara). La app nunca escribe en la base por su cuenta: pasa por aquí.
 */
export function controllersOf(entities: Entity[], db: Database): ServerController<Pojo>[] {
  return entities.map((entity) => new ServerController(entity, { db }));
}

/**
 * Las semillas: las tablas del DER y luego la semilla de la app.
 *
 * Es idempotente: correrla dos veces deja lo mismo (la segunda vez no cambia nada).
 */
export async function seed(o: {
  /** El router (el que sabe crear las tablas de los plugins). */
  router: { seed(): Promise<void> };
  /** La base de datos. */
  db: Database;
  /** Los plugins ya armados (la semilla de la app puede necesitarlos). */
  plugins: Record<string, ServerPlugin>;
  /** La extensión de la app (su semilla, si la trajo). */
  extension: ExtensionApp;
  /** La app (nombre, prefijo y usuario administrador). */
  app: { nombre: string; prefijo: string; adminUsuario: string };
}): Promise<void> {
  await o.router.seed();
  // el catalogo de acciones y los roles base son DATO de la base: se siembran si no existen
  await seedPermissions(o.plugins["permisos"], o.app.adminUsuario);
  await o.extension.seed?.({ db: o.db, plugins: o.plugins, app: o.app });
}

/**
 * EL CATÁLOGO DEL SISTEMA: qué hay, cómo se relaciona y qué se puede hacer.
 *
 * Se arma con lo que los plugins montados declaran (sus tablas, sus campos, sus relaciones y sus rutas) y con las
 * entidades que registró la app. Es la foto fidedigna de lo que el API expone: si algo no está aquí, no existe.
 */
export function catalogOf(o: {
  /** Los plugins montados (por su clave: `auth`, `permisos`, …). */
  plugins: Record<string, ServerPlugin>;
  /** Las entidades que registró la app. */
  entidades?: Entity[];
  /** Los plugins que la app además montó (por su nombre: los de la extensión de la app). */
  pluginsApp?: string[];
}): CatalogDer {
  const systems: SystemDer[] = [];
  const tables: TableDer[] = [];
  const relations: RelationDer[] = [];
  const actions: ActionDer[] = [];

  /** Un sistema ya declarado en la base (para el nombre y la descripción). */
  const declared = (key: string): SystemDeclared | undefined => SYSTEMS_BASE.find((s) => s.clave === key);

  /** Añade las tablas de un plugin (las de sus entidades) al catálogo. */
  const sumarPlugin = (key: string, plugin: ServerPlugin): void => {
    const def = plugin.def;
    const entities = Object.entries(def.entities ?? {});
    const system: SystemDer = {
      clave: key,
      nombre: declared(key)?.nombre ?? plugin.name,
      que: declared(key)?.que ?? "",
      tablas: entities.map(([k]) => k),
    };
    systems.push(system);

    for (const [keyEntity, entity] of entities) {
      const ctrl = plugin.controllers?.[keyEntity];
      if (!ctrl) continue;
      const table = tableOf(
        key,
        keyEntity,
        ctrl.entity,
        ctrl.table,
        entity.exposed === true,
        entity.administrable === true,
      );
      tables.push(table);
      relations.push(...table.relaciones);
      actions.push(...table.acciones);
    }

    // Las rutas irregulares del plugin (las que no son de una entidad).
    for (const [name, path] of Object.entries(def.irregularPaths ?? {})) {
      actions.push({
        verbo: name,
        metodo: path.method,
        ruta: path.path,
        sistema: key,
        publica: path.security === "public",
      });
    }
  };

  for (const [key, plugin] of Object.entries(o.plugins ?? {})) sumarPlugin(key, plugin);

  // La app: sus entidades (las que registró en su extensión) y sus plugins.
  const entitiesApp = o.entidades ?? [];
  const pluginsApp = (o.pluginsApp ?? []).map((name) => o.plugins[name]).filter((p): p is ServerPlugin => !!p);
  if (entitiesApp.length || pluginsApp.length) {
    const system: SystemDer = {
      clave: "app",
      nombre: "La app",
      que: "Las entidades y los plugins que registró la app.",
      tablas: entitiesApp.map((e) => e.name),
    };
    systems.push(system);
    for (const entity of entitiesApp) {
      const table = tableOf(
        "app",
        entity.name,
        entity,
        entity.table ?? entity.name,
        true,
        true,
      );
      tables.push(table);
      relations.push(...table.relaciones);
      actions.push(...table.acciones);
    }
    for (const plugin of pluginsApp) sumarPlugin(plugin.name, plugin);
  }

  return { sistemas: systems, tablas: tables, relaciones: relations, acciones: actions };
}

/**
 * LAS DEFINICIONES: los tipos, los esquemas y los controllers de todo lo montado, DE UNA VEZ.
 *
 * Es lo que expone el punto de acceso único (`src/index.ts`): los plugins montados, la definición de cada uno
 * (sus tipos y su JSON de esquema), sus controllers (los verbos de DER) y el catálogo del sistema.
 *
 * Con esto, otra app que quiera interactuar toma SOLO el index, pide las definiciones y hace sus acciones por
 * los controllers de DER. Nunca por la base de datos: eso no se expone.
 */
export function definitionsOf(o: {
  /** Los plugins montados (por su clave). */
  plugins: Record<string, ServerPlugin>;
  /** Las entidades que registró la app. */
  entidades?: Entity[];
  /** Los plugins que la app además montó (por su nombre). */
  pluginsApp?: string[];
}): Definitions {
  const controllers: Record<string, Record<string, ServerController<Pojo>>> = {};
  const defs: Record<string, ServerPluginDef> = {};
  for (const [key, plugin] of Object.entries(o.plugins ?? {})) {
    defs[key] = plugin.def;
    controllers[key] = plugin.controllers ?? {};
  }

  return {
    plugins: o.plugins ?? {},
    controllers,
    defs,
    catalogo: catalogOf({
      plugins: o.plugins ?? {},
      entidades: o.entidades ?? [],
      pluginsApp: o.pluginsApp ?? [],
    }),
  };
}

/** La tabla (entidad) de una entidad, con sus campos, sus relaciones y sus acciones. */
function tableOf(
  system: string,
  key: string,
  entity: Entity,
  table: string,
  expuesta: boolean,
  administrable: boolean,
): TableDer {
  const meta = entity.meta;
  const singular = entity.singularPath.join("/");
  const plural = entity.pluralPath.join("/");
  const pks = meta.pks.map((k) => `{${k}}`);
  const publica = !entity.def.security;

  const fields: FieldDer[] = Object.entries(meta.columns).map(([name, columna]) => ({
    nombre: name,
    tipo: columna.type,
    pk: meta.pks.includes(name),
    nullable: columna.nullable ?? !meta.pks.includes(name),
    longitud: columna.length,
    listar: columna.listar === true,
    unica: columna.unique === true,
    virtual: columna.virtual === true,
    valores: columna.enum,
  }));

  const relations: RelationDer[] = Object.entries(meta.relations).map(([name, relation]) => ({
    sistema: system,
    entidad: entity.name,
    nombre: name,
    tipo: relation.kind,
    destino: nameDestino(relation.target),
    por: { ...relation.on },
  }));

  const actions: ActionDer[] = [];
  if (expuesta) {
    actions.push({ verbo: "listar", metodo: "GET", ruta: plural, sistema: system, tabla: key, publica });
    actions.push({
      verbo: "consultar",
      metodo: "GET",
      ruta: [singular, ...pks].join("/"),
      sistema: system,
      tabla: key,
      publica,
    });
  }
  if (administrable) {
    actions.push({ verbo: "crear", metodo: "POST", ruta: plural, sistema: system, tabla: key, publica });
    actions.push({
      verbo: "modificar",
      metodo: "PUT",
      ruta: [singular, ...pks].join("/"),
      sistema: system,
      tabla: key,
      publica,
    });
    actions.push({
      verbo: "eliminar",
      metodo: "DELETE",
      ruta: [singular, ...pks].join("/"),
      sistema: system,
      tabla: key,
      publica,
    });
  }
  // Relacionar: la relación se pide con `include` en la consulta.
  for (const relation of relations) {
    actions.push({
      verbo: "relacionar",
      metodo: "GET",
      ruta: `${[singular, ...pks].join("/")}?include=${relation.nombre}`,
      sistema: system,
      tabla: key,
      publica,
    });
  }

  return {
    sistema: system,
    clave: key,
    nombre: entity.name,
    singular: entity.singular,
    plural: entity.plural,
    tabla: table,
    expuesta,
    administrable,
    campos: fields,
    relaciones: relations,
    acciones: actions,
  };
}

/** El nombre de la entidad destino de una relación (el schema la declara por nombre o por su clase). */
function nameDestino(destino: unknown): string {
  if (typeof destino === "string") return destino;
  if (typeof destino === "function") return destino.name;
  return "";
}
