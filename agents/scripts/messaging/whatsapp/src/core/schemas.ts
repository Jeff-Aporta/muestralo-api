/**
 * Tipos del gateway (todos en una línea, solo aquí). El modelo de datos (apps, números, contactos, conversaciones,
 * mensajes, eventos) es el del plugin `whatsapp` de ESTA app (`plugin/whatsapp/`): aquí solo lo que es del gateway.
 */
import { z } from "zod";
import type { ServerPlugin } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import type { WhatsappVerbs } from "../../plugin/whatsapp/schemas.ts";
import type { Acortador } from "../gateway/shortener.ts";
import type { Cdn } from "../gateway/public.ts";
import type { StorageOtp } from "../clients/otp.ts";
import type { QueueErrors } from "./errors.ts";
import type { Enrutador } from "../agent/router.ts";
import type { RegistroRamas } from "../gateway/branches.ts";
import type { RegistroAttempts } from "./attempts.ts";
import type { DescargadorMedio, SubidorMedio } from "../gateway/graph.ts";
import type { Transcriptor } from "../agent/stt.ts";
import type { ClienteIdentidad } from "../clients/identity.ts";
import type { RegistroRiesgo } from "../payments/risk.ts";
import type { AssignmentService } from "../gateway/assignment.ts";
import type { ServiceRegistro } from "./registry.ts";
import type { RegistroCentral } from "./central.ts";
import type { ClienteProfile } from "../clients/profile.ts";
import type { Embebedor } from "../agent/clean-response.ts";
import type { DetectorLanguage } from "../agent/language.ts";

/** Una app definida en `apps/<slug>/app.yml` + `contract.md`. */
export type AppDef = {
  slug: string;
  nombre: string;
  /** La carpeta de la app (`apps/<slug>`): donde están sus md (el contrato, la personalidad, el catálogo). */
  carpeta: string;
  descripcion: string;
  telefonos: string[];
  perfil: string;
  personalidad: string;
  capacidades: string[];
  idioma: string;
  autorespuesta: boolean;
  /** Si la app está activa (`activo: false` en el `app.yml` la desactiva: sus números caen al genérico). */
  activo: boolean;
  duenos: string[];
  plantillaFueraVentana: TemplateDef | null;
  contrato: string;
  /** `iapp` de api-crm que atiende esta app de WhatsApp (la app de negocio). */
  iapp: string | null;
  /** Si esta app habla con la API de api-crm (pedidos, pagos, errores…). */
  api: boolean;
  /** El tema de la app y sus ejemplos reales (los usa el filtro de tema). */
  tema?: { ejemplos: { en_tema: string[]; fuera_de_tema: string[] } };
};

/**
 * Plantilla aprobada en Meta (la única forma de escribir fuera de la ventana de 24 h).
 *
 * POR QUÉ LA CATEGORÍA: Meta no la pide en el cuerpo del mensaje, pero es la que se aprobó en el panel
 * de plantillas y lo que condiciona que la plantilla se pueda mandar (una de UTILITY —la que avisa de un
 * pago— no puede usarse para mandar publicidad, y al revés).
 */
export type TemplateDef = {
  nombre: string;
  idioma: string;
  /** La categoría con la que se aprobó en Meta. */
  categoria?: "UTILITY" | "UTILITY_MARKETING";
  /** Los parámetros del cuerpo de la plantilla ({{1}}, {{2}}…): los que Meta espera, en orden. */
  parametros?: string[];
};

/** Un número en el secrets.json (`whatsapp.numeros[]`). `token` = nombre del token de `tokens[]` que lo usa. */
export type NumberSecret = { phone_number_id: string; display_phone_number?: string; verified_name?: string; tipo?: string; app?: string; token?: string };

/** Un token de Meta en el secrets.json (`whatsapp.tokens[]`). */
export type TokenSecret = { nombre?: string; tipo?: string; token: string; caducidad?: string; permisos?: string[] };

/** Sección `whatsapp` del secrets.json (fuera del repo). */
export type Secrets = { app_id?: string; app_nombre?: string; waba_id?: string; wabas?: string[]; verify_token?: string; app_secret?: string | null; tokens?: TokenSecret[]; numeros?: NumberSecret[] };

/** Configuración efectiva del proceso (entorno + secretos). */
export type Config = {
  puerto: number;
  host: string;
  version: string;
  db: string;
  appsDir: string;
  adminToken: string;
  verifyToken: string;
  appSecret: string;
  dshBin: string;
  dshCwd: string;
  dshEnv: string;
  dshPerfilRespaldo: string;
  dshTimeoutMs: number;
  concurrencia: number;
  marcarLeido: boolean;
  autorespuesta: boolean;
  /** Fichero de entorno para el espejo local (sus variables son el valor por defecto de las que falten). */
  envFile: string;
  /** YAML con el registro de bifurcaciones. */
  ramas: string;
  /** Base de la API de api-crm (vacía = sin API: cola local de errores). */
  crmApi: string;
  /** EL TOKEN DEL CANAL del CRM: el que permite entregar los avisos de estado (`POST bot/estado`). */
  canalToken: string;
  /** Token de canal/sesión para api-crm (opcional). */
  crmToken: string;
  /** Llave para reportar errores sin sesión (si no, se pide al API). */
  crmLlave: string;
  /** Cola local de errores (mismo esquema que el plugin `errores` de DER). */
  archivoErrores: string;
  /** Códigos de un solo uso que el CRM pide enviar por WhatsApp. */
  archivoOtp: string;
  /** Sesiones de cliente de api-crm (por teléfono). */
  archivoClientes: string;
  /** Flujos a medio hacer (por conversación). */
  archivoPendientes: string;
  /** Lanzador con modelo (`dsh-modelo`): el que sabe elegir el modelo de la pila (qwen → minimax). */
  dshModeloBin: string;
  /** Argumentos previos del lanzador (p. ej. `bash` + ruta del script en el PC). */
  dshModeloArgs: string;
  /** Carpeta de overlays de modelo (la usa `dsh-modelo`). */
  dshModelosDir: string;
  /** Carpeta del estado de `dsh-modelo` (donde guarda los alias enfriados). Vacía = la de por defecto. */
  dshModeloEstado: string;
  /** Corte de cada sub-agente. */
  subagenteTimeoutMs: number;
  /** Si se pueden mandar plantillas fuera de la ventana de 24 h (local: 0). */
  plantillas: boolean;
  /**
   * LA RESPUESTA AUTOMÁTICA (`WA_RESPUESTA_AUTOMATICA`): APAGADA por defecto.
   *
   * Con ella apagada, el bot NO contesta por su cuenta: el webhook solo guarda el mensaje y despierta un `dsh`
   * que deja RECOMENDACIONES para el asesor. Con ella encendida, el bot vuelve a contestar solo (lo que el
   * autor prohibió el 22-dic-2026: nada sale sin que un asesor lo decida).
   */
  respuestaAutomatica: boolean;
  /** EL DESPERTADOR (`WA_DESPERTADOR`): encendido por defecto (es lo que deja las recomendaciones). */
  despertadorActivo: boolean;
  /** El corte de la sesión del `dsh` que se despierta (ms). */
  despertadorTimeoutMs: number;
  /** El tope de caracteres del contexto que se le da (los md de la app + los turnos). */
  despertadorMaxChars: number;
  /** Intentos de prompt-injection bloqueados (`WA_INTENTOS`). */
  archivoIntentos: string;
  /** La marca de riesgo (quién intentó manipular el negocio). */
  archivoRiesgo: string;
  /** Tiquetes en seguimiento (`WA_SEGUIMIENTO`). */
  archivoSeguimiento: string;
  /** El contador de avisos y la penalización del filtro de tema (`WA_TEMA`). */
  archivoTema: string;
  /** Cada cuánto se revisan los tiquetes abiertos (ms, 0 = nunca; `WA_SEGUIMIENTO_MS`). */
  seguimientoMs: number;
  /** Teléfonos root (`WA_ROOTS`, separados por coma). */
  roots: string[];
  /** El slug del ASISTENTE GENÉRICO: el que atiende los números sin app asignada (`WA_APP_GENERICA`). */
  appGenerica: string;
  /**
   * LA BASE DEL REGISTRO GENERAL (el del meta repo `muestralo-full`): la ruta de su `registro.sqlite`.
   * Vacía = no hay registro (y entonces el bot no cambia de comportamiento).
   */
  registroDb: string;
  /**
   * EL FLAG DEL REGISTRO GENERAL (`WA_REGISTRO_ACTIVO`): apagado por defecto.
   *
   * Con el flag apagado, el bot NO consulta el registro general y se comporta exactamente igual que antes.
   * Con el flag encendido, el bot LEE el registro general (solo lectura) para saber qué app atiende cada
   * número y qué raíz usa; si el registro no está o falla, el bot sigue con lo de siempre (nunca se queda mudo).
   */
  registroActivo: boolean;
  /**
   * EL REGISTRO CENTRAL DEL BUS (`WA_BUS_REGISTRO`): apagado por defecto.
   *
   * Con el flag apagado, el bot NO abre ninguna base del sistema central y se comporta EXACTAMENTE igual
   * que antes. Con el flag encendido, cada mensaje (el que sale y el que llega) queda en la base de SU app
   * (`apps/<slug>/db/<slug>.sqlite`; la del perfil para `inbox`), con el esquema estándar del bus.
   */
  busRegistro: boolean;
  /**
   * La base pública del bot (la con la que se arman los enlaces cortos de pago).
   *
   * Vacía = se deduce del host por el que entra el tráfico (el del túnel); si tampoco se puede, el bot no
   * manda enlaces de pago (prefiere no mandar un link directo de la pasarela).
   */
  urlBase: string;
  /** Carpeta que el bot publica por el CDN (`WA_CDN_CARPETA`; por defecto `public`). */
  cdnCarpeta: string;
  /** El prefijo con el que se publica esa carpeta (`WA_CDN_PREFIJO`; por defecto `wa`). */
  cdnPrefijo: string;
};

/**
 * UN MEDIO QUE MANDA EL BOT (el QR del cobro, por ejemplo).
 *
 * El archivo viaja por BYTES (base64 o data URL), nunca por URL: Meta descarga los archivos con SUS
 * servidores y una URL de 127.0.0.1 no la alcanza (el mensaje salía «enviado» pero nunca llegaba).
 */
export type MedioDispatch = {
  /** La clase de archivo, la del contrato del mensaje (`ZContenido.archivos[].clase`). */
  tipo: "imagen" | "audio" | "video" | "documento" | "sticker";
  /** Los bytes en base64 (o el data URL entero). */
  contenido: string;
  /** El mime del archivo (`image/png`). */
  mime: string;
  /** El nombre del archivo (documentos). */
  nombre?: string;
  /** El pie de foto (lo que sale bajo el medio). */
  pie?: string;
};

/**
 * LA PETICIÓN MULTIMEDIA DE `POST /enviar`: el mismo contrato que usa api-crm para entregar mensajes
 * (texto, botones, lista, enlace, medios, ubicación, contacto, reacción y plantilla).
 */
export type WaRequest =
  | { tipo: "texto"; texto: string; citar?: string }
  | { tipo: "botones"; texto: string; botones: { id?: string; titulo: string }[]; citar?: string }
  | { tipo: "lista"; texto: string; /** El texto del botón que abre la lista. */ boton?: string; secciones: { titulo?: string; filas: { id?: string; titulo: string; /** El texto entero, si no cabe en el título. */ descripcion?: string }[] }[]; citar?: string }
  | { tipo: "enlace"; texto: string; botones: { titulo: string; url: string }[]; citar?: string }
  | ({
    tipo: "imagen" | "audio" | "video" | "sticker" | "documento";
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

/** Resultado de un envío a la Graph API: `wamid` si Meta lo aceptó, o el error clasificado. */
export type Dispatch = { ok: boolean; wamid: string | null; error: string | null; codigo: number | null; intentos: number; reintentable: boolean };

/** Qué hacer con un error de Meta. */
export type Decision = { reintentar: boolean; esperaMs: number };

/** Función que manda un JSON a `/{phone_number_id}/messages`. */
export type Enviador = (iphone: string, body: Record<string, unknown>) => Promise<Dispatch>;

/** Turno para el bot. */
export type Turn = { role: "user" | "assistant"; content: string };

/** El bot: dado el perfil y el prompt, devuelve el texto (o lanza). El modelo es el del registro de ramas. */
export type Bot = (
  profile: string,
  prompt: string,
  modelo?: string,
  options?: {
    cwd?: string | null;
    /** Recibe el HILO DE PENSAMIENTO del agente y el modelo que contestó (para mostrarlo antes de la respuesta). */
    alRazonar?: (r: { razonamiento: string; modelo: string | null }) => void;
  },
) => Promise<string>;

/** Salida parseada de `dsh --json`. */
export type OutputDsh = { sesionId: string | null; texto: string; error: string | null };

/** Un trabajo de respuesta en la cola. */
export type Work = { iconversacion: string; idMensaje: string; ejecutar: () => Promise<void> };

/** Estado de la cola (para `/salud`). */
export type StateQueue = { pendientes: number; activos: number; conversaciones: number };

/** Cola por conversación con tope global. */
export type Queue = { encolar(t: Work): Promise<void>; vigente(iconversacion: string, idMessage: string): boolean; drenar(ms: number): Promise<void>; estado(): StateQueue };

/** El plugin `whatsapp` del bot ya armado (verbos de servidor): es de esta app, no del core. */
export type PluginWhatsapp = ServerPlugin & WhatsappVerbs;

/** Todo lo que necesita el gateway (inyectable: las pruebas cambian Meta y el bot por dobles). */
export type Dependencias = {
  cfg: Config;
  wa: PluginWhatsapp;
  apps: AppDef[];
  enviar: Enviador;
  cortesia: Enviador;
  bot: Bot;
  cola: Queue;
  /** El enrutador de bifurcaciones (registro + reglas + sub-agentes + acciones). */
  enrutador: Enrutador;
  /** Códigos de un solo uso (el CRM los pide y este bot los manda). */
  otp: StorageOtp;
  /** Cola local de errores (mismo esquema que el plugin `errores` de DER). */
  errores: QueueErrors;
  /**
   * Sube un archivo a Meta y devuelve su `media_id` (lo usa el bot para mandar el QR del cobro).
   * Si no está, los medios no se mandan (el bot sigue mandando el texto).
   */
  subirMedio?: SubidorMedio;
  /**
   * EL STT (la transcripción de la nota de voz): el MÓDULO COMPARTIDO de llaves gratis (`src/stt.ts`).
   * Sin él, el bot no transcribe: pide el mensaje por texto.
   */
  stt?: Transcriptor | null;
  /**
   * DESCARGA UN MEDIO DE META (la nota de voz) por su `media_id`.
   * Sin él, el bot no transcribe: pide el mensaje por texto.
   */
  descargarMedio?: DescargadorMedio | null;
  /** El registro de bifurcaciones (lo que se ve en `/ramas`). */
  registro: RegistroRamas;
  /** Intentos de prompt-injection bloqueados (lo que se ve en `/intentos`). */
  intentos?: RegistroAttempts;
  /**
   * EL ACORTADOR DE ENLACES: la URL corta que se manda al cliente (el enlace directo de la pasarela no sale nunca).
   * Sin acortador, el bot no manda links de pago: avisa y lo deja registrado.
   */
  acortador?: Acortador;
  /** El CDN del bot: los archivos que publica (`/cdn/<prefijo>/<ruta>`). */
  cdn?: Cdn;
  /**
   * LA IDENTIDAD DE QUIEN ESCRIBE: el mapa usuario↔apps y el nombre (el que va primero y se actualiza en
   * todo el sistema). Sin ella, el bot habla sin saber a quién.
   */
  identidad?: ClienteIdentidad | null;
  /**
   * EL PERFIL EMBEBIDO (el embebedor de usuarios del CRM): se alimenta con cada mensaje y da el contexto de la
   * persona y de los clientes parecidos. Nunca rompe la conversación.
   */
  perfil?: ClienteProfile | null;
  /**
   * EL PERFIL DEL NEGOCIO DE WHATSAPP (lo que el CRM pide por número: `GET`/`POST /perfil-negocio`).
   * Sin él, el bot no contesta a esas rutas (el CRM recibe un error claro).
   */
  businessProfile?: BusinessProfileService | null;
  /**
   * EL DETECTOR DEL IDIOMA (lo dice el modelo): comprueba que la respuesta saliera en el idioma del cliente y, si
   * no, la traduce. Sin él, el bot contesta como pueda (el modelo a veces contesta en el idioma del contrato).
   */
  idioma?: DetectorLanguage | null;
  /** El embebedor local (el del clasificador): detecta la fuga de prompt por significado, en cualquier idioma. */
  embebedor?: Embebedor | null;
  /** La marca de riesgo: precaución en el prompt y cierre de sesión (corte del historial). */
  riesgo?: RegistroRiesgo | null;
  /**
   * LA TABLA DE ASIGNACIÓN: qué número atiende qué app (el «appid»).
   *
   * Con ella, el cambio de app de un número es EN CALIENTE (sin reiniciar) y un número sin app asignada lo atiende
   * el asistente genérico. Sin ella, el bot se comporta como antes (solo la app que viene en el webhook).
   */
  asignacion?: AssignmentService | null;
  /**
   * EL REGISTRO GENERAL (el del meta repo `muestralo-full`): la fuente de verdad de qué app atiende qué
   * número. Es de SOLO LECTURA y solo se consulta si su flag está encendido; sin él, nada cambia.
   */
  registroGeneral?: ServiceRegistro | null;
  /**
   * EL REGISTRO CENTRAL (el del bus de mensajería): las conversaciones, en la base de SU app
   * (`apps/<slug>/db/<slug>.sqlite`, y la del perfil para `inbox`), con el esquema estándar del bus.
   *
   * Sin él, el bot NO abre ninguna base del sistema central y se comporta exactamente igual que antes.
   */
  central?: RegistroCentral | null;
  /**
   * EL DESPERTADOR: abre una sesión de `dsh` acotada por cada mensaje nuevo y deja SUS RECOMENDACIONES
   * (textos y acciones) para el asesor. Sin él, el bot se comporta como antes (nadie recommends nada).
   */
  despertador?: Despertador | null;
};

/**
 * LAS OPCIONES DE UN AVISO SUELTO (el resultado de un cobro al pagador).
 *
 * El documento es opcional: el API puede dar el comprobante en PDF (base64) y entonces sale como
 * documento de WhatsApp; si solo hay texto, el aviso sale como texto.
 */
export type NoticeOptions = {
  /** El comprobante en PDF (base64 o data URL): sale como documento detrás del texto. */
  documento?: { contenido: string; mime?: string; nombre?: string };
  /**
   * Los parámetros de la plantilla (los {{1}}, {{2}}… del cuerpo). Solo se usan si la plantilla de la
   * app los declara: mandarle parámetros a una plantilla sin huecos lo rechaza Meta (132005).
   */
  parametros?: string[];
};

/** El gateway armado: el handler HTTP y la ingesta serializada (para pruebas y para el apagado). */
export type Gateway = {
  fetch(req: Request): Promise<Response>;
  ingest<T>(f: () => Promise<T>): Promise<T>;
  /**
   * Avisa a un cliente suelto (sin que él haya escrito): el resultado de un cobro, el cambio de un
   * pedido. Sale por el número de LA EMPRESA del `iapp`: si esa app no existe, no se manda nada.
   */
  avisar(target: string, iapp: string, text: string, options?: NoticeOptions): Promise<boolean>;
};

/**
 * LA RESPUESTA DEL CLASIFICADOR LOCAL (el servicio HTTP de la máquina, `127.0.0.1:8087`).
 *
 * Es el paso barato de la cascada: si el servicio está seguro, no se llama a ningún modelo. Si la
 * respuesta no encaja en este contrato, el clasificador devuelve `null` y se pregunta al modelo.
 */
export const schemaClassified = z.object({
  /** La etiqueta que decide (un id de rama o `charla`). */
  etiqueta: z.string(),
  /** Lo seguro que es la respuesta (0..1). */
  confianza: z.number(),
  /** La probabilidad de cada etiqueta. */
  probabilidades: z.record(z.string(), z.number()).optional(),
  /** El umbral que el servicio usa para decir «esto ya está seguro». */
  umbral: z.number().optional(),
  /** Si el servicio está seguro de la etiqueta que devuelve. */
  seguro: z.boolean(),
  /** Cuánto tardó el servicio (ms). */
  ms: z.number().optional(),
});

/** Lo que devuelve el clasificador local (o `null` si no sabe o no responde). */
export type Classified = z.infer<typeof schemaClassified>;

/**
 * UNA RECOMENDACIÓN (lo que el `dsh` deja para el asesor): un TEXTO o una ACCIÓN.
 *
 * NUNCA se envía: el modo automático está apagado y el asesor decide (acepta, edita o descarta).
 */
export const schemaRecomendacion = z.object({
  /** `texto` = lo que se le puede responder al cliente; `accion` = lo que se le puede hacer (carrito, cobro…). */
  tipo: z.enum(["texto", "accion"]),
  /** Qué es: `respuesta`, `tono`, `ortografia`, `plantilla`, `carrito.agregar`, `cobro.generar`… */
  clave: z.string().min(1).max(80),
  /** El texto de la recomendación (si es de texto). */
  texto: z.string().max(4000).optional(),
  /** Por qué la recomienda (corto: lo ve el asesor). */
  motivo: z.string().max(400).optional(),
  /** Los datos de la acción (producto, cantidad, importe…; texto plano). */
  datos: z.record(z.string(), z.string()).optional(),
});

/** Una recomendación (el tipo vive aquí). */
export type Recomendacion = z.infer<typeof schemaRecomendacion>;

/** Lo que el `dsh` devuelve: la lista de recomendaciones. */
export const schemaRecomendaciones = z.object({
  recomendaciones: z.array(schemaRecomendacion).max(12),
});

/** La lista de recomendaciones del `dsh` (el tipo vive aquí). */
export type ListaRecomendaciones = z.infer<typeof schemaRecomendaciones>;

/**
 * LO QUE EL DESPERTADOR NECESITA DE UN MENSAJE NUEVO (el contexto mínimo de la sesión que se abre).
 */
export type EntradaDespertador = {
  /** El slug de la app que atiende el número (la identificada por su `phone_number_id`). */
  slugApp: string;
  /** La app de negocio en el CRM (`iapp`), si la app de WhatsApp la declara. */
  iapp: string | null;
  /** Quién escribe (el `wa_id`). */
  telefono: string;
  /** El número que atendió (el `phone_number_id`): con él, el CRM encuentra el chat. */
  iphone: string;
  /** La conversación (en el CRM, el chat). */
  iconversacion: string;
  /** El id del mensaje en Meta (el `wamid`). */
  wamid: string;
  /** Lo que escribió el cliente (vacío si es una nota de voz sin transcripción). */
  texto: string;
  /** Los últimos turnos (contexto mínimo: `user`/`assistant`). */
  turnos: { role: string; content: string; wamid?: string | null }[];
};

/** Lo que pasó con una entrada: `rechazado` (nadie la atiende), `recomendado` (dejó recomendaciones) o `error`. */
export type ResultadoDespertador = { estado: "rechazado" | "recomendado" | "error"; motivo: string; n: number };

/** EL DESPERTADOR: lo que se llama por cada mensaje nuevo (nunca envía: solo recomienda). */
export type Despertador = (e: EntradaDespertador) => Promise<ResultadoDespertador>;

/* ── PERFIL DEL NEGOCIO (lo que el CRM pide para cada número) ───────────────────────────── */

/**
 * LAS CATEGORÍAS (vertical) QUE ACEPTA META PARA EL PERFIL DEL NEGOCIO.
 *
 * Son las de la Graph API (`whatsapp_business_profile.vertical`): si el CRM manda otra, el bot la
 * rechaza con 400 (no se inventa una categoria).
 */
export const META_VERTICALS = [
  "ALCOHOL", "APPAREL", "AUTO", "BEAUTY", "EDU", "ENTERTAIN", "EVENT_PLAN", "FINANCE", "GOVT", "GROCERY",
  "HEALTH", "HOTEL", "NONPROFIT", "ONLINE_GAMBLING", "OTC_DRUGS", "OTHER", "PHYSICAL_GAMBLING", "PROF_SERVICES",
  "RESTAURANT", "RETAIL", "TRAVEL",
] as const;

/** La FOTO del perfil (la manda el CRM en base64; el bot la sube a Meta). */
export const schemaProfilePhoto = z.strictObject({
  datos: z.string().min(1),
  mime: z.enum(["image/jpeg", "image/png"]),
  nombre: z.string().max(120).optional(),
});

/**
 * LO QUE SE PUEDE CAMBIAR DEL PERFIL DEL NEGOCIO (los límites son los de Meta).
 *
 * `verified_name` NO está aquí a propósito: lo cambia Meta por su proceso de verificación, no la API.
 */
export const schemaBusinessProfile = z.strictObject({
  about: z.string().trim().max(139).optional(),
  address: z.string().trim().max(256).optional(),
  description: z.string().trim().max(512).optional(),
  email: z.string().trim().max(128).refine((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "el correo no parece un correo").optional(),
  websites: z.array(z.string().trim().max(256).refine((v) => /^https?:\/\/\S+$/i.test(v), "el sitio web debe empezar por http:// o https://")).max(2).optional(),
  vertical: z.union([z.enum(META_VERTICALS), z.literal("")]).optional(),
  foto: schemaProfilePhoto.optional(),
});

/** El tipo del perfil del negocio que se puede cambiar. */
export type BusinessProfile = z.infer<typeof schemaBusinessProfile>;

/** Lo que devuelve Meta del perfil del negocio (los vacíos llegan como cadena vacía). */
export const schemaBusinessProfileMeta = z.object({
  about: z.string().default(""),
  address: z.string().default(""),
  description: z.string().default(""),
  email: z.string().default(""),
  profile_picture_url: z.string().default(""),
  websites: z.array(z.string()).default([]),
  vertical: z.string().default(""),
});

/** El perfil del negocio tal como lo devuelve Meta. */
export type BusinessProfileMeta = z.infer<typeof schemaBusinessProfileMeta>;

/** Los datos públicos del número (el nombre verificado y el teléfono que ve el cliente). */
export const schemaBusinessNumber = z.object({
  display_phone_number: z.string().default(""),
  verified_name: z.string().default(""),
  quality_rating: z.string().default(""),
});

/** Los datos públicos del número. */
export type BusinessNumber = z.infer<typeof schemaBusinessNumber>;

/** La petición del CRM: qué número y qué se quiere cambiar. */
export const schemaProfileRequest = z.strictObject({
  phoneId: z.string().trim().min(1).max(40),
  perfil: schemaBusinessProfile,
});

/**
 * EL RESULTADO DE HABLAR CON META: o sale bien con el perfil y el número, o el motivo (con el estado
 * HTTP que espera el CRM: 400 para lo que es del usuario, 502 para lo que es de Meta).
 */
export type ResultBusinessProfile =
  | { ok: true; perfil: BusinessProfileMeta; numero: BusinessNumber }
  | { ok: false; status: 400 | 502; error: string };

/**
 * EL SERVICIO DEL PERFIL DEL NEGOCIO (habla con la Graph API de Meta).
 *
 * `numeros` son los `phone_number_id` que este servicio conoce: un número que no está ahí no se toca.
 */
export type BusinessProfileService = {
  /** Los `phone_number_id` conocidos (los del secrets.json y los de la base). */
  readonly numeros: readonly string[];
  /** Lee el perfil del negocio y los datos del número. */
  read(phoneId: string): Promise<ResultBusinessProfile>;
  /** Cambia el perfil del negocio (los campos y la foto) y devuelve cómo quedó. */
  write(phoneId: string, perfil: BusinessProfile): Promise<ResultBusinessProfile>;
};
