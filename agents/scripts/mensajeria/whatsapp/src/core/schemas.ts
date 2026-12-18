/**
 * Tipos del gateway (todos en una línea, solo aquí). El modelo de datos (apps, números, contactos, conversaciones,
 * mensajes, eventos) es el del plugin `whatsapp` de ESTA app (`plugin/whatsapp/`): aquí solo lo que es del gateway.
 */
import { z } from "zod";
import type { ServerPlugin } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import type { VerbosWhatsapp } from "../../plugin/whatsapp/schemas.ts";
import type { Acortador } from "../gateway/shortener.ts";
import type { Cdn } from "../gateway/public.ts";
import type { AlmacenOtp } from "../clients/otp.ts";
import type { ColaErrores } from "./errors.ts";
import type { Enrutador } from "../agent/router.ts";
import type { RegistroRamas } from "../gateway/branches.ts";
import type { RegistroIntentos } from "./attempts.ts";
import type { DescargadorMedio, SubidorMedio } from "../gateway/graph.ts";
import type { Transcriptor } from "../agent/stt.ts";
import type { ClienteIdentidad } from "../clients/identity.ts";
import type { RegistroRiesgo } from "../payments/risk.ts";
import type { ServicioAsignacion } from "../gateway/assignment.ts";
import type { ServicioRegistro } from "./registry.ts";
import type { RegistroCentral } from "./central.ts";
import type { ClientePerfil } from "../clients/profile.ts";
import type { Embebedor } from "../agent/clean-response.ts";
import type { DetectorIdioma } from "../agent/language.ts";

/** Una app definida en `apps/<slug>/app.yml` + `contrato.md`. */
export type AppDef = {
  slug: string;
  nombre: string;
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
  plantillaFueraVentana: PlantillaDef | null;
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
export type PlantillaDef = {
  nombre: string;
  idioma: string;
  /** La categoría con la que se aprobó en Meta. */
  categoria?: "UTILITY" | "UTILITY_MARKETING";
  /** Los parámetros del cuerpo de la plantilla ({{1}}, {{2}}…): los que Meta espera, en orden. */
  parametros?: string[];
};

/** Un número en el secrets.json (`whatsapp.numeros[]`). `token` = nombre del token de `tokens[]` que lo usa. */
export type NumeroSecreto = { phone_number_id: string; display_phone_number?: string; verified_name?: string; tipo?: string; app?: string; token?: string };

/** Un token de Meta en el secrets.json (`whatsapp.tokens[]`). */
export type TokenSecreto = { nombre?: string; tipo?: string; token: string; caducidad?: string; permisos?: string[] };

/** Sección `whatsapp` del secrets.json (fuera del repo). */
export type Secretos = { app_id?: string; app_nombre?: string; waba_id?: string; wabas?: string[]; verify_token?: string; app_secret?: string | null; tokens?: TokenSecreto[]; numeros?: NumeroSecreto[] };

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
export type MedioEnvio = {
  /** El tipo de medio (los que admite WhatsApp). */
  tipo: "image" | "audio" | "video" | "sticker" | "document";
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
export type PeticionWa =
  | { tipo: "texto"; texto: string; citar?: string }
  | { tipo: "botones"; texto: string; botones: { id?: string; titulo: string }[]; citar?: string }
  | { tipo: "lista"; texto: string; secciones: { titulo?: string; filas: { id?: string; titulo: string }[] }[]; citar?: string }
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
export type Envio = { ok: boolean; wamid: string | null; error: string | null; codigo: number | null; intentos: number; reintentable: boolean };

/** Qué hacer con un error de Meta. */
export type Decision = { reintentar: boolean; esperaMs: number };

/** Función que manda un JSON a `/{phone_number_id}/messages`. */
export type Enviador = (iphone: string, cuerpo: Record<string, unknown>) => Promise<Envio>;

/** Turno para el bot. */
export type Turno = { role: "user" | "assistant"; content: string };

/** El bot: dado el perfil y el prompt, devuelve el texto (o lanza). El modelo es el del registro de ramas. */
export type Bot = (
  perfil: string,
  prompt: string,
  modelo?: string,
  opciones?: {
    cwd?: string | null;
    /** Recibe el HILO DE PENSAMIENTO del agente y el modelo que contestó (para mostrarlo antes de la respuesta). */
    alRazonar?: (r: { razonamiento: string; modelo: string | null }) => void;
  },
) => Promise<string>;

/** Salida parseada de `dsh --json`. */
export type SalidaDsh = { sesionId: string | null; texto: string; error: string | null };

/** Un trabajo de respuesta en la cola. */
export type Trabajo = { iconversacion: string; idMensaje: string; ejecutar: () => Promise<void> };

/** Estado de la cola (para `/salud`). */
export type EstadoCola = { pendientes: number; activos: number; conversaciones: number };

/** Cola por conversación con tope global. */
export type Cola = { encolar(t: Trabajo): Promise<void>; vigente(iconversacion: string, idMensaje: string): boolean; drenar(ms: number): Promise<void>; estado(): EstadoCola };

/** El plugin `whatsapp` del bot ya armado (verbos de servidor): es de esta app, no del core. */
export type PluginWhatsapp = ServerPlugin & VerbosWhatsapp;

/** Todo lo que necesita el gateway (inyectable: las pruebas cambian Meta y el bot por dobles). */
export type Dependencias = {
  cfg: Config;
  wa: PluginWhatsapp;
  apps: AppDef[];
  enviar: Enviador;
  cortesia: Enviador;
  bot: Bot;
  cola: Cola;
  /** El enrutador de bifurcaciones (registro + reglas + sub-agentes + acciones). */
  enrutador: Enrutador;
  /** Códigos de un solo uso (el CRM los pide y este bot los manda). */
  otp: AlmacenOtp;
  /** Cola local de errores (mismo esquema que el plugin `errores` de DER). */
  errores: ColaErrores;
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
  intentos?: RegistroIntentos;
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
  perfil?: ClientePerfil | null;
  /**
   * EL DETECTOR DEL IDIOMA (lo dice el modelo): comprueba que la respuesta saliera en el idioma del cliente y, si
   * no, la traduce. Sin él, el bot contesta como pueda (el modelo a veces contesta en el idioma del contrato).
   */
  idioma?: DetectorIdioma | null;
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
  asignacion?: ServicioAsignacion | null;
  /**
   * EL REGISTRO GENERAL (el del meta repo `muestralo-full`): la fuente de verdad de qué app atiende qué
   * número. Es de SOLO LECTURA y solo se consulta si su flag está encendido; sin él, nada cambia.
   */
  registroGeneral?: ServicioRegistro | null;
  /**
   * EL REGISTRO CENTRAL (el del bus de mensajería): las conversaciones, en la base de SU app
   * (`apps/<slug>/db/<slug>.sqlite`, y la del perfil para `inbox`), con el esquema estándar del bus.
   *
   * Sin él, el bot NO abre ninguna base del sistema central y se comporta exactamente igual que antes.
   */
  central?: RegistroCentral | null;
};

/**
 * LAS OPCIONES DE UN AVISO SUELTO (el resultado de un cobro al pagador).
 *
 * El documento es opcional: el API puede dar el comprobante en PDF (base64) y entonces sale como
 * documento de WhatsApp; si solo hay texto, el aviso sale como texto.
 */
export type OpcionesAviso = {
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
  ingesta<T>(f: () => Promise<T>): Promise<T>;
  /**
   * Avisa a un cliente suelto (sin que él haya escrito): el resultado de un cobro, el cambio de un
   * pedido. Sale por el número de LA EMPRESA del `iapp`: si esa app no existe, no se manda nada.
   */
  avisar(para: string, iapp: string, texto: string, opciones?: OpcionesAviso): Promise<boolean>;
};

/**
 * LA RESPUESTA DEL CLASIFICADOR LOCAL (el servicio HTTP de la máquina, `127.0.0.1:8087`).
 *
 * Es el paso barato de la cascada: si el servicio está seguro, no se llama a ningún modelo. Si la
 * respuesta no encaja en este contrato, el clasificador devuelve `null` y se pregunta al modelo.
 */
export const esquemaClasificado = z.object({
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
export type Clasificado = z.infer<typeof esquemaClasificado>;
