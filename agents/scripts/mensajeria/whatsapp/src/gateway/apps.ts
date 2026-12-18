/**
 * Apps del gateway: `apps/<slug>/app.yml` (identidad, números, perfil del bot) + `contrato.md` (system prompt).
 * De aquí sale la configuración del plugin `whatsapp` del bot (`cfg.apps` + `cfg.numeros`).
 *
 * EL NÚMERO DE CADA APP: `telefonos` del `app.yml` (o `app` en el `secrets.json`) es la asignación INICIAL. La
 * asignación que manda es la de la tabla (la caliente): se cambia en caliente, sin reiniciar, y el `app.yml` no la
 * pisa al arrancar (ver `src/asignacion.ts`).
 */
import { parse } from "@std/yaml";
import { join } from "@std/path";
import type { WaAppInput } from "../../plugin/whatsapp/schemas.ts";
import type { WaNumeroInput } from "../../plugin/whatsapp/schemas.ts";
import type { AppDef } from "../core/schemas.ts";
import type { PlantillaDef } from "../core/schemas.ts";
import type { Secretos } from "../core/schemas.ts";

/**
 * Perfil DSH por defecto: el asistente de WhatsApp con MiniMax M3, mínimo (sin herramientas).
 * Las apps con raíz declaran el suyo (`dsh-whatsapp-minimax-raiz`) en su `app.yml`.
 */
export const PERFIL_POR_DEFECTO = "dsh-whatsapp-minimax";

const lista = (v: unknown): string[] => ((v ?? []) as unknown[]).map((x) => String(x).trim()).filter(Boolean);

/**
 * LA PLANTILLA FUERA DE LA VENTANA (la única forma de escribir cuando la ventana de 24 h está cerrada).
 *
 * En el `app.yml` puede venir como un objeto (`nombre`, `idioma`, `categoria`, `parametros`) o como el
 * nombre suelto. La CATEGORÍA (UTILITY / UTILITY_MARKETING) no la pide Meta en el mensaje, pero es la
 * con la que se aprobó en su panel: por eso se lee y se guarda.
 */
function plantillaDe(d: Record<string, any>): PlantillaDef | null {
  const bruto = d.plantilla_fuera_ventana;
  if (!bruto) return null;
  const esTexto = typeof bruto === "string";
  const nombre = String(esTexto ? bruto : bruto.nombre ?? "").trim();
  if (!nombre) return null;
  const categoria = String(esTexto ? "" : bruto.categoria ?? "").trim().toUpperCase();
  const parametros = lista(esTexto ? [] : bruto.parametros);
  return {
    nombre,
    idioma: String(esTexto ? d.idioma ?? "es" : bruto.idioma ?? d.idioma ?? "es"),
    ...(categoria === "UTILITY" || categoria === "UTILITY_MARKETING" ? { categoria } : {}),
    ...(parametros.length ? { parametros } : {}),
  };
}

/**
 * EL TEMA DE LA APP Y SUS EJEMPLOS REALES (los usa el filtro de tema).
 *
 * Los ejemplos van en el `app.yml` (`tema.ejemplos.en_tema` y `tema.ejemplos.fuera_de_tema`): son lo que
 * el clasificador local y el modelo usan para saber qué va con esta app y qué no.
 */
function temaDe(d: Record<string, any>): { ejemplos: { en_tema: string[]; fuera_de_tema: string[] } } {
  const bloque = (d["tema"] ?? {}) as Record<string, any>;
  const ejemplos = (bloque?.["ejemplos"] ?? {}) as Record<string, any>;
  return {
    ejemplos: {
      en_tema: lista(ejemplos["en_tema"]),
      fuera_de_tema: lista(ejemplos["fuera_de_tema"]),
    },
  };
}

/** El contrato de una carpeta (`contrato.md` o `CONTRATO.md`). */
function leerContrato(carpeta: string): string {
  for (const nombre of ["contrato.md", "CONTRATO.md"]) {
    try {
      return Deno.readTextFileSync(join(carpeta, nombre));
    } catch { /* sigue */ }
  }
  return "";
}

/** Lee todas las apps (carpetas con app.yml; `_x` y `.x` se ignoran), ordenadas por slug. */
export function cargarApps(raiz: string): AppDef[] {
  const apps: AppDef[] = [];
  let entradas: Deno.DirEntry[] = [];
  try {
    entradas = [...Deno.readDirSync(raiz)];
  } catch {
    return apps;
  }
  for (const e of entradas) {
    if (!e.isDirectory || e.name.startsWith("_") || e.name.startsWith(".")) continue;
    const carpeta = join(raiz, e.name);
    let crudo: string;
    try {
      crudo = Deno.readTextFileSync(join(carpeta, "app.yml"));
    } catch {
      continue;
    }
    const d = (parse(crudo) ?? {}) as Record<string, any>;
    const slug = String(d.slug ?? e.name);
    const plantilla = plantillaDe(d);
    apps.push({
      slug,
      nombre: String(d.nombre ?? slug),
      descripcion: String(d.descripcion ?? ""),
      telefonos: lista(d.telefonos),
      perfil: String(d.perfil ?? PERFIL_POR_DEFECTO),
      personalidad: String(d.personalidad ?? ""),
      capacidades: lista(d.capacidades),
      idioma: String(d.idioma ?? "es"),
      autorespuesta: d.autorespuesta !== false,
      activo: d.activo !== false,
      duenos: lista(d.duenos).map((x) => x.replace(/\D/g, "")),
      plantillaFueraVentana: plantilla,
      contrato: leerContrato(carpeta),
      iapp: d.iapp ? String(d.iapp) : null,
      api: d.api === true,
      tema: temaDe(d),
    });
  }
  return apps.sort((a, b) => a.slug.localeCompare(b.slug));
}

/** Prompt de sistema de una app: contrato + personalidad + capacidades + idioma. */
export function promptDeApp(app: AppDef): string {
  const capacidades = app.capacidades.length ? app.capacidades.map((c) => `- ${c}`).join("\n") : "- (ninguna)";
  // EL IDIOMA DE LA APP es el de sus plantillas de WhatsApp, no el de la respuesta: el cliente decide el idioma
  // (la última instrucción del prompt: el MISMO idioma en que escribió).
  return [
    app.contrato.trim(),
    "",
    "## Personalidad",
    app.personalidad,
    "",
    "## Capacidades habilitadas",
    capacidades,
    "",
    "## Idioma",
    `${app.idioma} (el de la app y el de sus plantillas; pero la respuesta va en el idioma en que te escribió el cliente)`,
  ].join("\n");
}

/**
 * `cfg` del plugin `whatsapp` de DER: las apps y los números (app.yml manda; el secrets.json completa).
 *
 * `appGenerica` es la app que atiende a los números SIN app asignada (el asistente genérico): la necesita el
 * plugin para registrar un número nuevo.
 */
export function cfgDePlugin(apps: AppDef[], sec: Secretos, appGenerica = ""): { apps: WaAppInput[]; numeros: WaNumeroInput[]; appGenerica: string } {
  const slugs = new Set(apps.map((a) => a.slug));
  const numeros = new Map<string, WaNumeroInput>();
  for (const n of sec.numeros ?? []) {
    if (!n.app || !slugs.has(n.app)) continue;
    numeros.set(n.phone_number_id, { iphone: n.phone_number_id, app: n.app, display: n.display_phone_number ?? null, nombre: n.verified_name ?? null, tipo: n.tipo === "produccion" ? "produccion" : "prueba" });
  }
  for (const a of apps) {
    for (const t of a.telefonos) {
      const previo = numeros.get(t);
      numeros.set(t, { ...(previo ?? { iphone: t, tipo: "prueba" as const }), app: a.slug });
    }
  }
  const appsCfg: WaAppInput[] = apps.map((a) => ({ slug: a.slug, nombre: a.nombre, perfil: a.perfil, contrato: promptDeApp(a), jconfig: { descripcion: a.descripcion, capacidades: a.capacidades, idioma: a.idioma, duenos: a.duenos, plantillaFueraVentana: a.plantillaFueraVentana }, bautorespuesta: a.autorespuesta, bactivo: a.activo }));
  return { apps: appsCfg, numeros: [...numeros.values()], appGenerica: appGenerica.trim() };
}
