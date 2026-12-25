/**
 * LOS TIPOS DEL DOBLE DE META (el módulo que el CRM consume por CDN).
 *
 * POR QUÉ ESTÁN EN ESTE FICHERO Y NO EN `src/core/schemas.ts`: el CRM baja este módulo por CDN (jsDelivr, con el
 * SHA pineado en su `deno.json`) y `src/core/schemas.ts` arrastra el alias desnudo de DER (`@Jeff-Aporta/DER/`).
 * Si el doble lo arrastrara, el CRM mezclaría dos versiones de DER en el mismo import map: la trampa de los pines
 * (`agents/herramientas/check-pines.mjs` del repo del CRM). Este fichero NO importa nada: el doble se baja y se usa
 * solo, sin pines que puedan cruzarse.
 *
 * QUÉ ES EL DOBLE: un simulador de `POST /{phone_number_id}/messages` de la Cloud API de Meta. Recibe el CUERPO que se
 * iba a mandar (o la petición neutra, y arma él el cuerpo) y contesta lo que contestaría Meta: el `wamid` del
 * mensaje, o el error REAL de Meta (131009, 131047, 131026, 131053…) con su código, su mensaje y su tipo.
 * Los límites que aplica son los que Meta publica (ver `agents/specs/meta-doble.md`).
 */

/** El error tal como lo devuelve la Graph API de Meta (la clave `error` del cuerpo de la respuesta). */
export type MetaError = {
  /** El código de Meta (131009, 131047, 131026, 131053…). */
  code: number;
  /** El mensaje de Meta, con su prefijo («(#131047) More than 24 hours…»). */
  message: string;
  /** El tipo de error de la Graph API («OAuthException»). */
  type: string;
  /** La explicación: la de Meta es en su idioma, aquí va en palabras (la que lee el asesor). */
  details: string;
  /** El identificador de traza. En el doble es local y se ve que es del doble («doble-…»). */
  fbtrace_id: string;
};

/** Lo que contesta la Graph API: el mensaje que salió o el error. */
export type MetaResponse =
  | { ok: true; http: number; wamid: string }
  | { ok: false; http: number; error: MetaError };

/** El resultado de validar un cuerpo (o un medio): vale, o no vale con el error de Meta. */
export type MetaValidation = { ok: true } | { ok: false; error: MetaError };

/**
 * LO QUE EL DOBLE SABE DEL CONTEXTO QUE META SÍ SABE (y el doble no puede saber solo):
 * la ventana de servicio, el destinatario, la cuota del número y la plantilla.
 */
export type MetaContext = {
  /** Hay ventana de servicio de 24 h abierta con el destinatario. */
  windowOpen?: boolean;
  /** El destinatario es un número de WhatsApp (si no, Meta no lo puede entregar: 131026). */
  recipientIsWhatsapp?: boolean;
  /** El número se quedó sin cuota de envío (Meta responde 130429). */
  quotaExhausted?: boolean;
  /** Cuántos parámetros espera la plantilla que se va a mandar (si no coincide, Meta la rechaza: 132000). */
  templateParameters?: number;
};

/**
 * EL PROBLEMA QUE ENCUENTRA EL DOBLE EN UN CUERPO: el código de Meta, el campo que falla y la explicación
 * (en palabras: la que lee el asesor).
 */
export type MetaProblem = { code: number; field: string; detail: string };

/** Un botón o una fila de una lista (la «opción» del bot y del CRM). */
export type MetaOption = { id?: string; titulo: string; descripcion?: string };

/**
 * LA PETICIÓN NEUTRA DEL MENSAJE (la del bot y la del CRM): el doble arma el cuerpo de Meta con ella.
 *
 * Los nombres de los campos son los del contrato que ya usan el bot (`WaRequest`) y el CRM (`RequestWa`), para que
 * las dos peticiones se puedan pasar tal cual.
 */
export type MetaRequest =
  | { tipo: "texto"; texto: string; citar?: string }
  | { tipo: "botones"; texto: string; botones: MetaOption[]; citar?: string }
  | {
    tipo: "lista";
    texto: string;
    /** El texto del botón que abre la lista (Meta lo exige). */
    boton?: string;
    secciones: { titulo?: string; filas: MetaOption[] }[];
    citar?: string;
  }
  | { tipo: "enlace"; texto: string; botones: { titulo: string; url: string }[]; citar?: string }
  | ({
    tipo: "imagen" | "audio" | "video" | "sticker" | "documento";
    /** El `media_id` que devolvió Meta al subir el archivo. */
    mediaId?: string;
    url?: string;
    pie?: string;
    nombre?: string;
    mime?: string;
    contenido?: string;
  } & { citar?: string })
  | { tipo: "ubicacion"; latitud: number; longitud: number; nombre: string; direccion?: string; citar?: string }
  | { tipo: "contacto"; nombre: string; telefonos: string[]; citar?: string }
  | { tipo: "reaccion"; emoji: string; idMensaje: string }
  | { tipo: "plantilla"; nombre: string; idioma: string; parametros?: string[] };
