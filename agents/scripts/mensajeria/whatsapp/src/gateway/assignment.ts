/**
 * LA TABLA DE ASIGNACIÓN: qué número de WhatsApp atiende qué app (el «appid»).
 *
 * QUÉ ES (lo observable):
 * - Hay UNA tabla (la de los números, `whatsapp_numeros`) que dice a qué app pertenece cada número. Un número
 *   pertenece como mucho a una app; una app puede atender varios números a la vez.
 * - La asignación es un dato CALIENTE: se cambia con el servicio vivo, sin editar ficheros y sin reiniciar. El
 *   siguiente mensaje de ese número lo atiende el asistente de la app nueva.
 * - Un número SIN app asignada lo atiende el ASISTENTE GENÉRICO (la personalidad de «Jeff», el contrato de
 *   `chat-assistant`). Un número con una app que no existe o que está desactivada también cae al genérico (y
 *   queda en el log: nunca se queda mudo).
 * - Al arrancar, la asignación guardada MANDA: un `app.yml` que declara un número no pisa lo que ya se cambió
 *   en caliente.
 *
 * POR QUÉ VIVE EN EL BOT Y NO EN EL PLUGIN: el plugin es la tabla (guarda y devuelve filas); la POLÍTICA de a qué
 * app cae cada número (y cuál es el genérico) es del bot, porque depende de las apps del repo y del contrato.
 */
import { log } from "../core/log.ts";
import { logError } from "../core/log.ts";
import type { AppDef, PluginWhatsapp } from "../core/schemas.ts";
import type { WaApp, WaNumero } from "../../plugin/whatsapp/schemas.ts";
import type { ServicioRegistro } from "../core/registry.ts";

/** El asistente genérico (la personalidad de «Jeff»): el que atiende los números sin app asignada. */
export const APP_GENERICA_POR_DEFECTO = "chat-assistant";

/** UNA FILA DE LA TABLA DE ASIGNACIÓN (lo que se ve en el estado de los números). */
export type FilaAsignacion = {
  /** El Phone Number ID del número. */
  iphone: string;
  /** La app asignada (la genérica = el número no tiene appid propia). */
  app: string | null;
  /** La app que ATIENDE este número ahora mismo (la genérica si la asignada no vale). */
  appEfectiva: string | null;
  /** Si la app que lo atiende es el asistente genérico. */
  generica: boolean;
  /** Por qué no se atiende por la app asignada (`null` si no hay problema). */
  motivo: string | null;
  /** El teléfono visible del número (`+57 323 917 9004`). */
  display: string | null;
  /** El nombre verificado del número en Meta. */
  nombre: string | null;
  /** Si el número es de pruebas o de producción. */
  tipo: "prueba" | "produccion";
  /** Si el número está activo (desactivado = no lo atiende nadie). */
  activa: boolean;
};

/** LO QUE RESUELVE LA ASIGNACIÓN PARA UN MENSAJE. */
export type Resolucion = {
  /** El número del que se trata. */
  iphone: string;
  /** La app que atiende (la del plugin, con su contrato y su perfil). `null` = no lo atiende nadie. */
  app: WaApp | null;
  /** El slug de esa app. */
  slug: string | null;
  /** Si la app que atiende es el asistente genérico. */
  generica: boolean;
  /** La app que estaba asignada (la que vale, o la que no). */
  asignada: string | null;
  /** Por qué se cayó al genérico (o por qué no lo atiende nadie). `null` si todo está bien. */
  motivo: string | null;
};

/** Lo que sabe del número en Meta (el teléfono visible y el nombre verificado). */
export type MetaNumero = { display?: string | null; nombre?: string | null };

/** EL SERVICIO DE ASIGNACIÓN (la tabla, en caliente). */
export type ServicioAsignacion = {
  /** Todas las filas de la tabla (con la app que atiende cada número). */
  listar(): Promise<FilaAsignacion[]>;
  /** Asigna (o quita) la app de un número, en caliente. `app` a `null` = sin app (lo atiende el genérico). */
  asignar(iphone: string, app: string | null, extra?: { display?: string | null; nombre?: string | null; tipo?: "prueba" | "produccion" }): Promise<FilaAsignacion>;
  /** La app que atiende un número AHORA (con el motivo si cae al genérico). */
  resolver(iphone: string): Promise<Resolucion>;
  /** El slug del asistente genérico. */
  generica: string;
};

/** Las opciones del servicio. */
export type OpcionesAsignacion = {
  /** El plugin de WhatsApp (la tabla). */
  wa: PluginWhatsapp;
  /** Las apps del repo ( personalize, tema y si la app existe de verdad). */
  apps: AppDef[];
  /** El slug del asistente genérico (`chat-assistant` por defecto). */
  appGenerica?: string;
  /** Pregunta a Meta por el teléfono visible y el nombre verificado de un número (opcional). */
  consultarMeta?: (iphone: string) => Promise<MetaNumero | null>;
  /**
   * EL REGISTRO GENERAL (opcional): la fuente de verdad de qué app atiende qué número (la del meta repo
   * `muestralo-full`). Solo se consulta si su flag está ENCENDIDO; si no, el bot se comporta EXACTAMENTE
   * igual que antes (la tabla de este bot manda sola).
   */
  registro?: ServicioRegistro | null;
};

/** La app del repo convertida en la fila del plugin (para cuando la fila en la base no está). */
function appDeDisco(def: AppDef): WaApp {
  return {
    slug: def.slug,
    nombre: def.nombre,
    perfil: def.perfil,
    contrato: def.contrato,
    jconfig: {
      descripcion: def.descripcion,
      capacidades: def.capacidades,
      idioma: def.idioma,
      duenos: def.duenos,
      plantillaFueraVentana: def.plantillaFueraVentana,
    },
    bautorespuesta: def.autorespuesta,
    bactivo: true,
    fhcre: new Date().toISOString(),
  };
}

  /**
   * Crea el servicio de la tabla de asignación.
   *
   * La tabla es la del plugin (los números): su columna `app` ES la asignación. Aquí vive la política (qué app
   * atiende cada número, cuál es el genérico y qué se avisa cuando la asignada no vale).
   *
   * CÓMO SE REPRESENTA «SIN APP ASIGNADA»: con la app GENÉRICA (la del asistente de «Jeff»). La columna `app` no
   * puede quedar vacía (la base la exige), así que el número sin appid propia es un número asignado al genérico:
   * lo que se ve y lo que lo atiende es lo mismo.
   */
export function crearAsignacion(op: OpcionesAsignacion): ServicioAsignacion {
  const generica = (op.appGenerica ?? APP_GENERICA_POR_DEFECTO).trim() || APP_GENERICA_POR_DEFECTO;
  const apps = op.apps ?? [];

  /**
   * Si la app existe de verdad.
   *
   * POR QUÉ EL DISCO MANDA: una app que se borra del repo (`apps/<slug>/`) ya no tiene contrato ni personalidad que
   * ofrecer. Si la lista de apps está vacía (los dobles de las pruebas) no se puede opinar: manda la base.
   */
  const existeEnDisco = (slug: string): boolean => apps.length === 0 || apps.some((a) => a.slug === slug);

  /** El asistente genérico (la fila de la base si está; si no, la del repo). */
  const appGenerica = async (): Promise<WaApp | null> => {
    const fila = await op.wa.app(generica).catch(() => null);
    if (fila && fila.bactivo) return fila;
    const def = apps.find((a) => a.slug === generica);
    return def ? appDeDisco(def) : null;
  };

  /**
   * LA APP QUE ATIENDE UN NÚMERO SEGÚN EL REGISTRO GENERAL (el del meta repo `muestralo-full`).
   *
   * QUÉ ES: la fuente de verdad de QUÉ APP ATIENDE QUÉ NÚMERO. El bot la consulta SOLO si su flag está
   * encendido; con el flag apagado devuelve `null` y el bot se comporta EXACTAMENTE igual que antes.
   *
   * POR QUÉ EL NÚMERO SE BUSCA POR DOS VALORES: en el bot, un número se identifica por su Phone Number ID
   * (`iphone`) y además sabe su teléfono visible; en el registro general el número se guarda como lo metió
   * el meta repo (uno u otro). Se prueban los dos y se comparan también solo por dígitos (con o sin `+`).
   */
  const appDelRegistro = async (
    iphone: string,
    display?: string | null,
  ): Promise<{ prefijo: string; nombre: string; rol: string } | null> => {
    const reg = op.registro;
    if (!reg || !reg.activo || !reg.disponible) return null;
    try {
      const v = reg.appDeNumero([iphone, display ?? ""]);
      return v ? { prefijo: v.prefijo, nombre: v.nombre, rol: v.rol } : null;
    } catch (e) {
      logError("registro_consulta_error", e, { iphone });
      return null;
    }
  };

  /**
   * LA APP QUE DECIDE EL REGISTRO GENERAL (y su fila en la base), si el registro la tiene.
   *
   * `null` si el registro no lo conoce, si la app no está en este repo o si está desactivada (entonces el
   * número lo atiende el asistente genérico, como siempre).
   */
  const appPorRegistro = async (iphone: string, display?: string | null): Promise<WaApp | null> => {
    const delRegistro = await appDelRegistro(iphone, display);
    if (!delRegistro) return null;
    const def = apps.find((a) => a.slug === delRegistro.prefijo);
    if (!def || !def.activo) return null;
    const app = (await op.wa.app(def.slug).catch(() => null)) ?? appDeDisco(def);
    // QUÉ DECIDIÓ EL REGISTRO GENERAL: queda en el log (el número y la app que lo atienden).
    log("registro_app", { iphone, app: def.slug, rol: delRegistro.rol });
    return app;
  };

  /** La resolución a partir de la fila (sin volver a buscarla). */
  const resolverFila = async (fila: WaNumero | null, iphone: string): Promise<Resolucion> => {
    const asignada = fila?.app?.trim() ? fila.app.trim() : null;
    // EL NÚMERO ESTÁ DESACTIVADO: no lo atiende nadie (ni su app ni el genérico).
    if (fila && !fila.bactivo) {
      return { iphone, app: null, slug: null, generica: false, asignada, motivo: "el numero esta desactivado" };
    }
    // SIN ASIGNACIÓN (o número que aún no estaba en la tabla): el asistente genérico.
    if (!asignada) {
      // EL REGISTRO GENERAL (flag encendido): si el meta repo dice que este número es de una app que
      // existe en este repo, la atiende esa app (el registro es la fuente de verdad de los VÍNCULOS).
      const delRegistro = await appPorRegistro(iphone, fila?.display ?? null);
      if (delRegistro) {
        return {
          iphone,
          app: delRegistro,
          slug: delRegistro.slug,
          generica: false,
          asignada: delRegistro.slug,
          motivo: null,
        };
      }
      const app = await appGenerica();
      return {
        iphone,
        app,
        slug: app?.slug ?? null,
        generica: true,
        asignada: null,
        motivo: fila ? "el numero no tiene app asignada" : "el numero no estaba en la tabla",
      };
    }
    // ESTÁ ASIGNADO AL GENÉRICO: es un número sin appid propia (lo atiende el asistente de «Jeff»).
    if (asignada === generica) {
      // EL REGISTRO GENERAL (flag encendido): el genérico es el valor por defecto de la tabla, así que el
      // registro general puede traer la app REAL de ese número (el vínculo del meta repo manda).
      const delRegistro = await appPorRegistro(iphone, fila?.display ?? null);
      if (delRegistro && delRegistro.slug !== generica) {
        return {
          iphone,
          app: delRegistro,
          slug: delRegistro.slug,
          generica: false,
          asignada: delRegistro.slug,
          motivo: null,
        };
      }
      const app = await appGenerica();
      return { iphone, app, slug: app?.slug ?? null, generica: true, asignada, motivo: null };
    }
    // LA APP ASIGNADA TIENE QUE EXISTIR Y ESTAR ACTIVA: si no, cae al genérico (y se avisa en el log).
    const def = await op.wa.app(asignada).catch(() => null);
    if (!def) {
      const app = await appGenerica();
      return { iphone, app, slug: app?.slug ?? null, generica: true, asignada, motivo: `la app "${asignada}" no existe` };
    }
    if (!def.bactivo) {
      const app = await appGenerica();
      return { iphone, app, slug: app?.slug ?? null, generica: true, asignada, motivo: `la app "${asignada}" esta desactivada` };
    }
    if (!existeEnDisco(asignada)) {
      const app = await appGenerica();
      return { iphone, app, slug: app?.slug ?? null, generica: true, asignada, motivo: `la app "${asignada}" no esta en el repo` };
    }
    return { iphone, app: def, slug: asignada, generica: false, asignada, motivo: null };
  };

  /** La fila de la tabla con la app que la atiende. */
  const filaDe = async (fila: WaNumero): Promise<FilaAsignacion> => {
    const r = await resolverFila(fila, fila.iphone);
    return {
      iphone: fila.iphone,
      app: fila.app?.trim() ? fila.app.trim() : null,
      appEfectiva: r.slug,
      generica: r.generica,
      motivo: r.motivo,
      display: fila.display,
      nombre: fila.nombre,
      tipo: fila.tipo,
      activa: fila.bactivo,
    };
  };

  return {
    generica,

    async listar(): Promise<FilaAsignacion[]> {
      const filas = await op.wa.numerosTodos();
      const salida: FilaAsignacion[] = [];
      for (const f of filas) salida.push(await filaDe(f));
      return salida;
    },

    async asignar(
      iphone: string,
      app: string | null,
      extra?: { display?: string | null; nombre?: string | null; tipo?: "prueba" | "produccion" },
    ): Promise<FilaAsignacion> {
      // SIN APP (o app vacía): el número pasa al ASISTENTE GENÉRICO (el de «Jeff»). Es lo mismo que saying que no
      // tiene appid propia, y es lo que la tabla puede guardar (la columna `app` no puede quedar vacía).
      const slug = app?.trim() ? app.trim() : generica;
      const def = await op.wa.app(slug).catch(() => null);
      const hay = apps.map((a) => a.slug).join(", ") || "(ninguna)";
      if (!def) throw new Error(`La app "${slug}" no existe: no se puede asignar. Las que hay: ${hay}`);
      if (!def.bactivo) throw new Error(`La app "${slug}" esta desactivada: no se puede asignar`);
      if (!existeEnDisco(slug)) throw new Error(`La app "${slug}" no esta en el repo: no se puede asignar`);
      const previa = await op.wa.numero(iphone).catch(() => null);
      const fila = await op.wa.asignarNumero({
        iphone,
        app: slug,
        ...(extra?.display !== undefined ? { display: extra.display } : {}),
        ...(extra?.nombre !== undefined ? { nombre: extra.nombre } : {}),
        ...(extra?.tipo !== undefined ? { tipo: extra.tipo } : {}),
      });
      // EL NOMBRE Y EL TELÉFONO DEL NÚMERO: si no los tiene, se le preguntan a Meta (si se puede).
      if (op.consultarMeta && (!fila.nombre || !fila.display)) {
        const meta = await op.consultarMeta(iphone).catch((e) => {
          logError("numero_meta_error", e, { iphone });
          return null;
        });
        if (meta && (!fila.nombre || !fila.display)) {
          const cambios: { nombre?: string | null; display?: string | null } = {};
          if (!fila.nombre && meta.nombre) cambios.nombre = meta.nombre;
          if (!fila.display && meta.display) cambios.display = meta.display;
          if (Object.keys(cambios).length) {
            const guardado = await op.wa.asignarNumero({ iphone, app: slug, ...cambios });
            return await filaDe(guardado);
          }
        }
      }
      log("asignacion_cambiada", { iphone, app: slug, anterior: previa?.app?.trim() || null });
      return await filaDe(fila);
    },

    async resolver(iphone: string): Promise<Resolucion> {
      const fila = await op.wa.numero(iphone).catch(() => null);
      return await resolverFila(fila, iphone);
    },
  };
}
