/**
 * Tipos del detector de tipado (`verificar-tipado.ts`): lo que encuentra y la forma del `deno.json` que vigila.
 */
import { z } from "zod";

/** Un hallazgo del detector: dónde, qué regla y el texto de la línea. */
export const ZHallazgo = z.strictObject({
  ruta: z.string(),
  linea: z.number().int(),
  regla: z.string(),
  texto: z.string(),
});

/** Un hallazgo del detector. */
export type Hallazgo = z.infer<typeof ZHallazgo>;

/** Lo que el detector necesita leer del `deno.json` (lo demás del fichero no le importa). */
export type ConfigTipado = z.infer<typeof ZConfigTipado>;

export const ZConfigTipado = z.object({
  compilerOptions: z.record(z.string(), z.unknown()).optional(),
  lint: z.object({
    rules: z.object({
      include: z.array(z.string()).optional(),
      exclude: z.array(z.string()).optional(),
    }).optional(),
  }).optional(),
});
