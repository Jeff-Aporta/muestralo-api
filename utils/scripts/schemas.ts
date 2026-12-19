/**
 * Tipos del detector de tipado (`verify-typing.ts`): lo que encuentra y la forma del `deno.json` que vigila.
 */
import { z } from "zod";

/** Un hallazgo del detector: dónde, qué regla y el texto de la línea. */
export const ZFinding = z.strictObject({
  path: z.string(),
  line: z.number().int(),
  rule: z.string(),
  text: z.string(),
});

/** Un hallazgo del detector. */
export type Finding = z.infer<typeof ZFinding>;

/** Lo que el detector necesita leer del `deno.json` (lo demás del fichero no le importa). */
export type TypingConfig = z.infer<typeof ZTypingConfig>;

export const ZTypingConfig = z.object({
  compilerOptions: z.record(z.string(), z.unknown()).optional(),
  lint: z.object({
    rules: z.object({
      include: z.array(z.string()).optional(),
      exclude: z.array(z.string()).optional(),
    }).optional(),
  }).optional(),
});
