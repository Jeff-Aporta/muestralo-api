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
  AccionDer,
  CampoDer,
  CatalogoDer,
  Definiciones,
  ExtensionApp,
  RelacionDer,
  SistemaDeclarado,
  SistemaDer,
  TablaDer,
} from "./schemas.ts";
import { SISTEMAS_BASE, ZCatalogoDer } from "./schemas.ts";
import { sembrarPermisos } from "./semilla.ts";

/**
 * El JSON TRANSVERSAL de la base: el plugin `sistema`, el del catálogo. No tiene tablas propias (la base de datos
 * no se expone): solo rutas irregulares de lectura, con su Zod de respuesta en `schemas.ts` y sus `ops` de cliente.
 *
 * ```ts
 * const sistema = createClient(sistemaPlugin, { baseUrl: "/api", headers: auth.headers });
 * const { tablas } = await sistema.tablas();
 * ```
 */
export const sistemaPlugin: PluginDef = {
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
        catalogo(this: ClientPlugin): Promise<CatalogoDer> {
          return this.call<CatalogoDer>("catalogo");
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
        sistemas(this: ClientPlugin): Promise<Pick<CatalogoDer, "sistemas">> {
          return this.call<Pick<CatalogoDer, "sistemas">>("sistemas");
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
        tablas(this: ClientPlugin): Promise<Pick<CatalogoDer, "tablas">> {
          return this.call<Pick<CatalogoDer, "tablas">>("tablas");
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
        relaciones(this: ClientPlugin): Promise<Pick<CatalogoDer, "relaciones">> {
          return this.call<Pick<CatalogoDer, "relaciones">>("relaciones");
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
        acciones(this: ClientPlugin): Promise<Pick<CatalogoDer, "acciones">> {
          return this.call<Pick<CatalogoDer, "acciones">>("acciones");
        },
      },
    },
  },
};

/** Valida que algo es un catálogo (el contrato de `sistemaPlugin`): lanza si la forma no es la del Zod. */
export function validarCatalogo(valor: unknown): CatalogoDer {
  return ZCatalogoDer.parse(valor);
}

/** La base de datos de la app (SQLite, en la ruta que le pasan). */
export function abrirBase(ruta: string): Database {
  return sqliteDatabase(ruta);
}

/**
 * Los controllers del servidor de las entidades de la app.
 *
 * Cada controller sabe listar, consultar, crear, modificar y eliminar (y resolver las relaciones que la entidad
 * declara). La app nunca escribe en la base por su cuenta: pasa por aquí.
 */
export function controllersDe(entidades: Entity[], db: Database): ServerController<Pojo>[] {
  return entidades.map((entidad) => new ServerController(entidad, { db }));
}

/**
 * Las semillas: las tablas del DER y luego la semilla de la app.
 *
 * Es idempotente: correrla dos veces deja lo mismo (la segunda vez no cambia nada).
 */
export async function sembrar(o: {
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
  await sembrarPermisos(o.plugins["permisos"], o.app.adminUsuario);
  await o.extension.seed?.({ db: o.db, plugins: o.plugins, app: o.app });
}

/**
 * EL CATÁLOGO DEL SISTEMA: qué hay, cómo se relaciona y qué se puede hacer.
 *
 * Se arma con lo que los plugins montados declaran (sus tablas, sus campos, sus relaciones y sus rutas) y con las
 * entidades que registró la app. Es la foto fidedigna de lo que el API expone: si algo no está aquí, no existe.
 */
export function catalogoDe(o: {
  /** Los plugins montados (por su clave: `auth`, `permisos`, …). */
  plugins: Record<string, ServerPlugin>;
  /** Las entidades que registró la app. */
  entidades?: Entity[];
  /** Los plugins que la app además montó (por su nombre: los de la extensión de la app). */
  pluginsApp?: string[];
}): CatalogoDer {
  const sistemas: SistemaDer[] = [];
  const tablas: TablaDer[] = [];
  const relaciones: RelacionDer[] = [];
  const acciones: AccionDer[] = [];

  /** Un sistema ya declarado en la base (para el nombre y la descripción). */
  const declarado = (clave: string): SistemaDeclarado | undefined => SISTEMAS_BASE.find((s) => s.clave === clave);

  /** Añade las tablas de un plugin (las de sus entidades) al catálogo. */
  const sumarPlugin = (clave: string, plugin: ServerPlugin): void => {
    const def = plugin.def;
    const entidades = Object.entries(def.entities ?? {});
    const sistema: SistemaDer = {
      clave,
      nombre: declarado(clave)?.nombre ?? plugin.name,
      que: declarado(clave)?.que ?? "",
      tablas: entidades.map(([k]) => k),
    };
    sistemas.push(sistema);

    for (const [claveEntidad, entidad] of entidades) {
      const ctrl = plugin.controllers?.[claveEntidad];
      if (!ctrl) continue;
      const tabla = tablaDe(
        clave,
        claveEntidad,
        ctrl.entity,
        ctrl.table,
        entidad.exposed === true,
        entidad.administrable === true,
      );
      tablas.push(tabla);
      relaciones.push(...tabla.relaciones);
      acciones.push(...tabla.acciones);
    }

    // Las rutas irregulares del plugin (las que no son de una entidad).
    for (const [nombre, path] of Object.entries(def.irregularPaths ?? {})) {
      acciones.push({
        verbo: nombre,
        metodo: path.method,
        ruta: path.path,
        sistema: clave,
        publica: path.security === "public",
      });
    }
  };

  for (const [clave, plugin] of Object.entries(o.plugins ?? {})) sumarPlugin(clave, plugin);

  // La app: sus entidades (las que registró en su extensión) y sus plugins.
  const entidadesApp = o.entidades ?? [];
  const pluginsApp = (o.pluginsApp ?? []).map((nombre) => o.plugins[nombre]).filter((p): p is ServerPlugin => !!p);
  if (entidadesApp.length || pluginsApp.length) {
    const sistema: SistemaDer = {
      clave: "app",
      nombre: "La app",
      que: "Las entidades y los plugins que registró la app.",
      tablas: entidadesApp.map((e) => e.name),
    };
    sistemas.push(sistema);
    for (const entidad of entidadesApp) {
      const tabla = tablaDe(
        "app",
        entidad.name,
        entidad,
        entidad.table ?? entidad.name,
        true,
        true,
      );
      tablas.push(tabla);
      relaciones.push(...tabla.relaciones);
      acciones.push(...tabla.acciones);
    }
    for (const plugin of pluginsApp) sumarPlugin(plugin.name, plugin);
  }

  return { sistemas, tablas, relaciones, acciones };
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
export function definicionesDe(o: {
  /** Los plugins montados (por su clave). */
  plugins: Record<string, ServerPlugin>;
  /** Las entidades que registró la app. */
  entidades?: Entity[];
  /** Los plugins que la app además montó (por su nombre). */
  pluginsApp?: string[];
}): Definiciones {
  const controllers: Record<string, Record<string, ServerController<Pojo>>> = {};
  const defs: Record<string, ServerPluginDef> = {};
  for (const [clave, plugin] of Object.entries(o.plugins ?? {})) {
    defs[clave] = plugin.def;
    controllers[clave] = plugin.controllers ?? {};
  }

  return {
    plugins: o.plugins ?? {},
    controllers,
    defs,
    catalogo: catalogoDe({
      plugins: o.plugins ?? {},
      entidades: o.entidades ?? [],
      pluginsApp: o.pluginsApp ?? [],
    }),
  };
}

/** La tabla (entidad) de una entidad, con sus campos, sus relaciones y sus acciones. */
function tablaDe(
  sistema: string,
  clave: string,
  entidad: Entity,
  tabla: string,
  expuesta: boolean,
  administrable: boolean,
): TablaDer {
  const meta = entidad.meta;
  const singular = entidad.singularPath.join("/");
  const plural = entidad.pluralPath.join("/");
  const pks = meta.pks.map((k) => `{${k}}`);
  const publica = !entidad.def.security;

  const campos: CampoDer[] = Object.entries(meta.columns).map(([nombre, columna]) => ({
    nombre,
    tipo: columna.type,
    pk: meta.pks.includes(nombre),
    nullable: columna.nullable ?? !meta.pks.includes(nombre),
    longitud: columna.length,
    listar: columna.listar === true,
    unica: columna.unique === true,
    virtual: columna.virtual === true,
    valores: columna.enum,
  }));

  const relaciones: RelacionDer[] = Object.entries(meta.relations).map(([nombre, relacion]) => ({
    sistema,
    entidad: entidad.name,
    nombre,
    tipo: relacion.kind,
    destino: nombreDestino(relacion.target),
    por: { ...relacion.on },
  }));

  const acciones: AccionDer[] = [];
  if (expuesta) {
    acciones.push({ verbo: "listar", metodo: "GET", ruta: plural, sistema, tabla: clave, publica });
    acciones.push({
      verbo: "consultar",
      metodo: "GET",
      ruta: [singular, ...pks].join("/"),
      sistema,
      tabla: clave,
      publica,
    });
  }
  if (administrable) {
    acciones.push({ verbo: "crear", metodo: "POST", ruta: plural, sistema, tabla: clave, publica });
    acciones.push({
      verbo: "modificar",
      metodo: "PUT",
      ruta: [singular, ...pks].join("/"),
      sistema,
      tabla: clave,
      publica,
    });
    acciones.push({
      verbo: "eliminar",
      metodo: "DELETE",
      ruta: [singular, ...pks].join("/"),
      sistema,
      tabla: clave,
      publica,
    });
  }
  // Relacionar: la relación se pide con `include` en la consulta.
  for (const relacion of relaciones) {
    acciones.push({
      verbo: "relacionar",
      metodo: "GET",
      ruta: `${[singular, ...pks].join("/")}?include=${relacion.nombre}`,
      sistema,
      tabla: clave,
      publica,
    });
  }

  return {
    sistema,
    clave,
    nombre: entidad.name,
    singular: entidad.singular,
    plural: entidad.plural,
    tabla,
    expuesta,
    administrable,
    campos,
    relaciones,
    acciones,
  };
}

/** El nombre de la entidad destino de una relación (el schema la declara por nombre o por su clase). */
function nombreDestino(destino: unknown): string {
  if (typeof destino === "string") return destino;
  if (typeof destino === "function") return destino.name;
  return "";
}
