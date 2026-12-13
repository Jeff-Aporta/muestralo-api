/**
 * schemas.ts — LOS TIPOS Y LOS ZOD DE LAS PRUEBAS.
 *
 * Aquí **no hay lógica**: solo la forma de lo que las pruebas leen (las respuestas del API, la bandeja de errores y
 * la salida del verificador de autonomía). Cada prueba valida con su Zod lo que llega de fuera y usa el tipo
 * derivado (`z.infer`), en vez de un `as`.
 */
import { z } from "zod";

/** Zod de la respuesta del login (el token de la sesión). */
export const ZLogin = z.looseObject({ token: z.string() });

/** Zod de `GET /api/info`. */
export const ZInfo = z.looseObject({
  app: z.looseObject({ nombre: z.string(), prefijo: z.string() }),
  plugins: z.array(z.string()),
});

/** Zod de `GET /api/salud`. */
export const ZSalud = z.looseObject({
  ok: z.boolean(),
  listo: z.boolean(),
  uptimeSeg: z.number(),
});

/** Zod de `GET /api/reglas`. */
export const ZReglas = z.looseObject({
  reglas: z.array(z.looseObject({ nombre: z.string() })),
});

/** Zod de `GET /api/catalogo` (lo que se mira: sistemas, tablas, relaciones y acciones). */
export const ZCatalogo = z.looseObject({
  sistemas: z.array(z.looseObject({ clave: z.string() })),
  tablas: z.array(
    z.looseObject({
      nombre: z.string(),
      tabla: z.string(),
      campos: z.array(z.looseObject({ nombre: z.string() })),
      acciones: z.array(z.looseObject({ verbo: z.string() })),
    }),
  ),
  relaciones: z.array(z.looseObject({ nombre: z.string() })),
  acciones: z.array(z.looseObject({ verbo: z.string(), ruta: z.string() })),
});

/**
 * Zod de una fila de la bandeja de errores (lo que se ve desde fuera: metadatos, nada de datos de clientes).
 */
export const ZFilaBandeja = z.looseObject({
  ierror: z.number(),
  titulo: z.string(),
  tipo: z.string().nullish(),
  severidad: z.string().nullish(),
  estado: z.string().nullish(),
  ruta: z.string().nullish(),
  huella: z.string().nullish(),
  repeticiones: z.number().nullish(),
});

/** Una fila de la bandeja de errores. */
export type FilaBandeja = z.infer<typeof ZFilaBandeja>;

/** Zod de las filas de la bandeja de errores. */
export const ZFilasBandeja = z.array(ZFilaBandeja);

/**
 * Zod de la configuración del plugin de errores ya montado (lo que se mira: que NO traiga triggers, porque la
 * tabla es un buzón y no un botón).
 */
export const ZCfgErrores = z.looseObject({
  triggers: z.array(z.unknown()).optional(),
});

/** Zod de una capacidad tal y como la devuelve el verificador de autonomía. */
export const ZCapacidadAutonomia = z.looseObject({
  id: z.string(),
  ok: z.boolean(),
  motivo: z.string(),
  fichero: z.string().optional(),
  linea: z.number().optional(),
});

/** Una capacidad tal y como la devuelve el verificador de autonomía. */
export type CapacidadAutonomia = z.infer<typeof ZCapacidadAutonomia>;

/** Zod de la salida del verificador de autonomía. */
export const ZSalidaAutonomia = z.looseObject({
  app: z.string(),
  verde: z.boolean(),
  capacidades: z.array(ZCapacidadAutonomia),
});

/** Zod de la fila de un pedido (el plugin de prueba de las herramientas). */
export const ZFilaPedido = z.looseObject({
  ipedido: z.number(),
  cliente: z.string(),
  total: z.number().optional(),
});

/** Zod de la fila de una cita (el plugin de prueba de las herramientas). */
export const ZFilaCita = z.looseObject({
  icita: z.number(),
  solicitud: z.string(),
  horario: z.string().optional(),
});
