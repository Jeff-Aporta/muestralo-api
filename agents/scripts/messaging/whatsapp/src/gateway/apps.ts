/**
 * Apps del gateway: `apps/<slug>/app.yml` (identidad, números, perfil del bot) + `contract.md` (system prompt).
 * De aquí sale la configuración del plugin `whatsapp` del bot (`cfg.apps` + `cfg.numeros`).
 *
 * EL NÚMERO DE CADA APP: `telefonos` del `app.yml` (o `app` en el `secrets.json`) es la asignación INICIAL. La
 * asignación que manda es la de la tabla (la caliente): se cambia en caliente, sin reiniciar, y el `app.yml` no la
 * pisa al arrancar (ver `src/assignment.ts`).
 */
import { parse } from "@std/yaml";
import { join } from "@std/path";
import type { WaAppInput } from "../../plugin/whatsapp/schemas.ts";
import type { WaNumberInput } from "../../plugin/whatsapp/schemas.ts";
import type { AppDef } from "../core/schemas.ts";
import type { TemplateDef } from "../core/schemas.ts";
import type { Secrets } from "../core/schemas.ts";

/**
 * Perfil DSH por defecto: el asistente de WhatsApp con MiniMax M3, mínimo (sin herramientas).
 * Las apps con raíz declaran el suyo (`dsh-whatsapp-minimax-raiz`) en su `app.yml`.
 */
export const PROFILE_POR_DEFECTO = "dsh-whatsapp-minimax";

const list = (v: unknown): string[] => ((v ?? []) as unknown[]).map((x) => String(x).trim()).filter(Boolean);

/**
 * LA PLANTILLA FUERA DE LA VENTANA (la única forma de escribir cuando la ventana de 24 h está cerrada).
 *
 * En el `app.yml` puede venir como un objeto (`nombre`, `idioma`, `categoria`, `parametros`) o como el
 * nombre suelto. La CATEGORÍA (UTILITY / UTILITY_MARKETING) no la pide Meta en el mensaje, pero es la
 * con la que se aprobó en su panel: por eso se lee y se guarda.
 */
function templateOf(d: Record<string, any>): TemplateDef | null {
  const bruto = d.plantilla_fuera_ventana;
  if (!bruto) return null;
  const esText = typeof bruto === "string";
  const name = String(esText ? bruto : bruto.nombre ?? "").trim();
  if (!name) return null;
  const category = String(esText ? "" : bruto.categoria ?? "").trim().toUpperCase();
  const parameters = list(esText ? [] : bruto.parametros);
  return {
    nombre: name,
    idioma: String(esText ? d.idioma ?? "es" : bruto.idioma ?? d.idioma ?? "es"),
    ...(category === "UTILITY" || category === "UTILITY_MARKETING" ? { categoria: category } : {}),
    ...(parameters.length ? { parametros: parameters } : {}),
  };
}

/**
 * EL TEMA DE LA APP Y SUS EJEMPLOS REALES (los usa el filtro de tema).
 *
 * Los ejemplos van en el `app.yml` (`tema.ejemplos.en_tema` y `tema.ejemplos.fuera_de_tema`): son lo que
 * el clasificador local y el modelo usan para saber qué va con esta app y qué no.
 */
function topicOf(d: Record<string, any>): { ejemplos: { en_tema: string[]; fuera_de_tema: string[] } } {
  const bloque = (d["tema"] ?? {}) as Record<string, any>;
  const examples = (bloque?.["ejemplos"] ?? {}) as Record<string, any>;
  return {
    ejemplos: {
      en_tema: list(examples["en_tema"]),
      fuera_de_tema: list(examples["fuera_de_tema"]),
    },
  };
}

/** El contrato de una carpeta (`contract.md` o `CONTRATO.md`). */
function readContrato(folder: string): string {
  for (const name of ["contract.md", "CONTRATO.md"]) {
    try {
      return Deno.readTextFileSync(join(folder, name));
    } catch { /* sigue */ }
  }
  return "";
}

/** Lee todas las apps (carpetas con app.yml; `_x` y `.x` se ignoran), ordenadas por slug. */
export function loadApps(raiz: string): AppDef[] {
  const apps: AppDef[] = [];
  let inputs: Deno.DirEntry[] = [];
  try {
    inputs = [...Deno.readDirSync(raiz)];
  } catch {
    return apps;
  }
  for (const e of inputs) {
    if (!e.isDirectory || e.name.startsWith("_") || e.name.startsWith(".")) continue;
    const folder = join(raiz, e.name);
    let crudo: string;
    try {
      crudo = Deno.readTextFileSync(join(folder, "app.yml"));
    } catch {
      continue;
    }
    const d = (parse(crudo) ?? {}) as Record<string, any>;
    const slug = String(d.slug ?? e.name);
    const template = templateOf(d);
    apps.push({
      slug,
      nombre: String(d.nombre ?? slug),
      carpeta: folder,
      descripcion: String(d.descripcion ?? ""),
      telefonos: list(d.telefonos),
      perfil: String(d.perfil ?? PROFILE_POR_DEFECTO),
      personalidad: String(d.personalidad ?? ""),
      capacidades: list(d.capacidades),
      idioma: String(d.idioma ?? "es"),
      autorespuesta: d.autorespuesta !== false,
      activo: d.activo !== false,
      duenos: list(d.duenos).map((x) => x.replace(/\D/g, "")),
      plantillaFueraVentana: template,
      contrato: readContrato(folder),
      iapp: d.iapp ? String(d.iapp) : null,
      api: d.api === true,
      tema: topicOf(d),
    });
  }
  return apps.sort((a, b) => a.slug.localeCompare(b.slug));
}

/** Prompt de sistema de una app: contrato + personalidad + capacidades + idioma. */
export function promptOfApp(app: AppDef): string {
  const capabilities = app.capacidades.length ? app.capacidades.map((c) => `- ${c}`).join("\n") : "- (ninguna)";
  // EL IDIOMA DE LA APP es el de sus plantillas de WhatsApp, no el de la respuesta: el cliente decide el idioma
  // (la última instrucción del prompt: el MISMO idioma en que escribió).
  return [
    app.contrato.trim(),
    "",
    "## Personalidad",
    app.personalidad,
    "",
    "## Capacidades habilitadas",
    capabilities,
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
export function cfgOfPlugin(apps: AppDef[], sec: Secrets, appGeneric = ""): { apps: WaAppInput[]; numeros: WaNumberInput[]; appGenerica: string } {
  const slugs = new Set(apps.map((a) => a.slug));
  const numbers = new Map<string, WaNumberInput>();
  for (const n of sec.numeros ?? []) {
    if (!n.app || !slugs.has(n.app)) continue;
    numbers.set(n.phone_number_id, { iphone: n.phone_number_id, app: n.app, display: n.display_phone_number ?? null, nombre: n.verified_name ?? null, tipo: n.tipo === "produccion" ? "produccion" : "prueba" });
  }
  for (const a of apps) {
    for (const t of a.telefonos) {
      const previo = numbers.get(t);
      numbers.set(t, { ...(previo ?? { iphone: t, tipo: "prueba" as const }), app: a.slug });
    }
  }
  const appsCfg: WaAppInput[] = apps.map((a) => ({ slug: a.slug, nombre: a.nombre, perfil: a.perfil, contrato: promptOfApp(a), jconfig: { descripcion: a.descripcion, capacidades: a.capacidades, idioma: a.idioma, duenos: a.duenos, plantillaFueraVentana: a.plantillaFueraVentana }, bautorespuesta: a.autorespuesta, bactivo: a.activo }));
  return { apps: appsCfg, numeros: [...numbers.values()], appGenerica: appGeneric.trim() };
}
