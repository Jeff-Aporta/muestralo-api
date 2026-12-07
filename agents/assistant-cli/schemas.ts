/**
 * schemas.ts — LOS TIPOS de la invocación del asistente (`invoke.ts`).
 *
 * Aquí **no hay lógica**: solo la forma de lo que entra y lo que sale. `invoke.ts` los consume con `import type`
 * (el runtime lo borra: este módulo no añade ninguna dependencia al asistente).
 *
 * | Tipo                 | Qué es                                                            |
 * |----------------------|-------------------------------------------------------------------|
 * | `CanalAsistente`     | Los canales con asistente.                                        |
 * | `Atencion`           | Qué atención se da.                                               |
 * | `ClaimsSesion`       | Lo que el verificador devuelve de un JWT válido.                  |
 * | `VerificadorJwt`     | El verificador del JWT de la app (se inyecta).                    |
 * | `SesionAsistente`    | La sesión ya resuelta: quién habla y con qué atención.            |
 * | `EntradaInvocacion`  | Los datos de una invocación.                                      |
 * | `OpcionesInvocacion` | Cómo se lanza (todo con valores por defecto).                     |
 * | `ComandoDsh`         | El comando que se lanza.                                          |
 * | `ResultadoInvocacion`| El resultado de invocar.                                          |
 */

/** Los canales con asistente. */
export type CanalAsistente = "wpp" | "tg";

/** Qué atención se da. */
export type Atencion = "administrador" | "cliente" | "anonimo";

/** Lo que el verificador de la identidad devuelve de un JWT válido (null: JWT inválido o vencido). */
export type ClaimsSesion = { sub: string; rol?: string | undefined; roles?: string[] | undefined } | null;

/** El verificador del JWT de la app (el de su plugin de identidad). Se inyecta. */
export type VerificadorJwt = (token: string) => Promise<ClaimsSesion> | ClaimsSesion;

/** La sesión ya resuelta: quién habla y con qué atención. */
export type SesionAsistente = {
  atencion: Atencion;
  /** El identificador de quien habla (usuario del JWT o cliente vinculado al número), si se conoce. */
  id?: string | undefined;
  /** El rol verificado (nunca el que diga el mensaje). */
  rol?: string | undefined;
};

/** Los datos de una invocación. */
export type EntradaInvocacion = {
  /** El nombre comercial de la app (con el que saluda y habla; nunca el `iapp`). */
  appNombre: string;
  /** El identificador interno de la app (para el perfil de dsh; no se le muestra al cliente). */
  iapp: string;
  /** La carpeta de la app (donde está su `root/`). */
  appDir: string;
  /** El mensaje que llegó. */
  mensaje: string;
  /** La sesión ya resuelta (`resolverSesion`). */
  sesion: SesionAsistente;
  /** Cuándo fue el último mensaje del cliente (para la vigencia de 48 h). Sin dato, la sesión es nueva. */
  ultimaActividad?: Date | undefined;
  /** El id de Telegram de quien escribe (solo `tg`). */
  telegramId?: string | undefined;
  /** Los ids de Telegram autorizados (solo `tg`). */
  administradoresTelegram?: readonly string[] | undefined;
};

/** Cómo se lanza (todo con valores por defecto; se inyecta para probar sin lanzar nada). */
export type OpcionesInvocacion = {
  /** El binario de dsh. */
  dsh?: string;
  /** La carpeta de los overlays de modelo de dsh (si no, solo se declara el modelo por variable de entorno). */
  overlaysDir?: string | undefined;
  /** Quién ejecuta el comando (por defecto, `Deno.Command`). */
  ejecutar?: (comando: ComandoDsh) => Promise<{ codigo: number; salida: string }>;
  /** El «ahora» (para probar la vigencia). */
  ahora?: Date;
};

/** El comando que se lanza. */
export type ComandoDsh = { programa: string; args: string[]; env: Record<string, string> };

/** El resultado de invocar. */
export type ResultadoInvocacion =
  | { ok: true; respuesta: string; reiniciada: boolean }
  | { ok: false; motivo: string; respuesta?: string };
